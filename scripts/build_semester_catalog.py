"""Build a versioned semester catalog from the university's mixed source formats.

This is an ingestion tool, not part of the web application's runtime. It accepts
the portal TSV export, faculty PDF tables, the curated schedule workbook, and the
CMP department timetable export, then writes deterministic JSON that can be
reviewed and committed.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
import subprocess
import zipfile
import xml.etree.ElementTree as ET
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable


DAYS = {"Saturday", "Sunday", "Monday", "Tuesday", "Wednesday", "Thursday"}

# The workbook contains course titles but not codes. These mappings were checked
# against Cairo University Faculty of Engineering's 2023 CCE bylaws and Fall 2025
# exam schedule. Keep this mapping explicit so future updates fail visibly when a
# new or renamed course appears.
WORKBOOK_CODE_BY_NAME = {
    "APT": "CMPS211",
    "Advanced Cybersecurity": "CMPS452",
    "Advanced Database Systems": "CMPS401",
    "Algorithms Design and Analysis": "CMPS302",
    "Comp. Graphics and Real-Time Rendering": "CMPS346",
    "Compilers and Languages": "CMPS403",
    "Computer Architecture": "CMPS301",
    "Computer Consultation": "CMPS425",
    "Computer Networks-1": "CMPS405",
    "Data Structures and Algorithms": "CMPS103",
    "Engineering Seminar": "CCES280",
    "Generative AI for Software Testing": "CMPS457",
    "Graduation Project-1": "CCES481",
    "Image Processing and Computer Vision": "CMPS446",
    "Intro to Database Management Systems": "CMPS202",
    "Introduction to Logic Design": "CMPS118",
    "Logic Design": "CMPS101",
    "Machine Intelligence": "CMPS402",
    "Microprocessor Systems": "CMPS201",
    "Mobile robotics": "CMPS456",
    "Natural Language Processing": "CMPS454",
    "Operating Systems": "CMPS303",
    "Pattern Recognition": "CMPS450",
    "Programming Techniques": "CMPS102",
    "Project Management": "GENS249",
    "Reinforcement Learning Course": "CMPS458",
}

CANONICAL_NAME_BY_CODE = {
    "CMPS211": "Advanced Programming Techniques",
    "CMPS302": "Algorithms Design and Analysis",
    "CMPS346": "Computer Graphics and Real-Time Rendering",
    "CMPS450": "Pattern Recognition and Artificial Neural Networks",
}


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def clean(value: Any) -> str:
    return str(value or "").replace("_", "").strip()


def parse_clock(value: str) -> tuple[int, int]:
    match = re.fullmatch(r"\s*(\d{1,2}):(\d{2})\s*", clean(value))
    if not match:
        raise ValueError(f"Invalid time: {value!r}")
    hour, minute = map(int, match.groups())
    if 1 <= hour <= 7:
        hour += 12
    if not 0 <= hour <= 23 or not 0 <= minute <= 59:
        raise ValueError(f"Invalid time: {value!r}")
    return hour, minute


def time_payload(start: str, end: str, rounded_end: bool = False) -> dict[str, Any]:
    start_hour, start_minute = parse_clock(start)
    end_hour, end_minute = parse_clock(end)
    if end_hour * 60 + end_minute <= start_hour * 60 + start_minute and end_hour < 12:
        end_hour += 12
    if rounded_end:
        # The curated workbook displays block boundaries (e.g. 08:00-11:00),
        # while portal/PDF rows use the actual 10:50 end time.
        end_hour, end_minute = divmod(end_hour * 60 + end_minute - 10, 60)
    return {
        "startHour": start_hour + start_minute / 60,
        "endHour": end_hour + end_minute / 60,
        "startString": f"{start_hour:02d}:{start_minute:02d}",
        "endString": f"{end_hour:02d}:{end_minute:02d}",
    }


def normalize_type(value: str) -> str:
    lowered = clean(value).lower()
    if "lab" in lowered:
        return "Laboratory"
    if "tutorial" in lowered or "section" in lowered:
        return "Tutorial"
    return "Lecture"


def portal_rows(path: Path) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for line_number, line in enumerate(path.read_text(encoding="utf-8-sig").splitlines(), 1):
        parts = [part.strip() for part in line.split("\t")]
        if len(parts) < 8:
            continue
        code = clean(parts[1])
        day = clean(parts[5])
        if not code or day not in DAYS:
            continue
        session = time_payload(parts[6], parts[7])
        if len(parts) > 12 and parts[12].strip():
            session["location"] = parts[12].strip()
        rows.append({
            "code": code,
            "name": parts[2].strip(),
            "group": clean(parts[3]) or "1",
            "type": normalize_type(parts[4]),
            "day": day,
            "source": "portal-tsv",
            "sourceRow": line_number,
            **session,
        })
    return rows


def block_times(begin: str, end: str) -> dict[str, Any]:
    """Convert whole-hour block boundaries (9-11) to class times (09:00-10:50)."""
    return time_payload(f"{int(begin)}:00", f"{int(end)}:00", rounded_end=True)


# "Code Name DayName BeginTime EndTime SessionType GROUP" tables (GENS/MTHS).
HOUR_TABLE_HEADER = re.compile(r"Code\s+Name\s+DayName\s+BeginTime\s+EndTime\s+SessionType\s*GROUP")
HOUR_TABLE_ROW = re.compile(
    r"^([A-Z]{4}\d{3})\s+(.+?)\s+(" + "|".join(sorted(DAYS)) + r")\s+"
    r"(\d{1,2})\s+(\d{1,2})\s+(Lecture|Tutorial|Laboratory|Lab)\s+(\d+)$"
)


def hour_table_rows(text: str) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    pending = ""
    for line_number, line in enumerate(text.splitlines(), 1):
        line = line.strip()
        if re.match(r"^[A-Z]{4}\d{3}\b", line):
            if pending:
                raise ValueError(f"Unreadable PDF row: {pending!r}")
            pending = line
        elif pending:
            # Long course names push the rest of the row onto the next line.
            pending = f"{pending} {line}"
        else:
            continue
        match = HOUR_TABLE_ROW.match(pending)
        if not match:
            continue
        code, name, day, begin, end, kind, group = match.groups()
        rows.append({
            "code": code,
            "name": name,
            "group": group,
            "type": normalize_type(kind),
            "day": day,
            "source": "faculty-pdf",
            "sourceRow": line_number,
            **block_times(begin, end),
        })
        pending = ""
    if pending:
        raise ValueError(f"Unreadable PDF row: {pending!r}")
    return rows


def pdf_rows(path: Path) -> list[dict[str, Any]]:
    if shutil.which("pdftotext"):
        text = subprocess.run(
            ["pdftotext", "-raw", "-enc", "UTF-8", str(path), "-"],
            check=True, capture_output=True, encoding="utf-8",
        ).stdout
        if HOUR_TABLE_HEADER.search(text):
            # The title is printed after the table, so stop before it.
            body = [line for line in text.splitlines() if "_Courses" not in line]
            return hour_table_rows("\n".join(body))
    try:
        import pdfplumber
    except ImportError as exc:
        raise RuntimeError("PDF import requires pdfplumber") from exc

    rows: list[dict[str, Any]] = []
    with pdfplumber.open(path) as document:
        for page_number, page in enumerate(document.pages, 1):
            for table in page.extract_tables() or []:
                for row_number, row in enumerate(table, 1):
                    if not row or len(row) < 7 or clean(row[0]).lower() == "code":
                        continue
                    code = clean(row[0])
                    day = clean(row[4])
                    if not code or day not in DAYS:
                        continue
                    rows.append({
                        "code": code,
                        "name": clean(row[1]),
                        "group": clean(row[2]) or "1",
                        "type": normalize_type(row[3]),
                        "day": day,
                        "source": "faculty-pdf",
                        "sourceRow": f"{page_number}:{row_number}",
                        **time_payload(row[5], row[6]),
                    })
    return rows


def workbook_rows(path: Path) -> list[dict[str, Any]]:
    try:
        from openpyxl import load_workbook
    except ImportError as exc:
        raise RuntimeError("Workbook import requires openpyxl") from exc

    workbook = load_workbook(path, read_only=True, data_only=True)
    if "Day-by-Day Schedule" not in workbook.sheetnames:
        raise ValueError("Workbook is missing the 'Day-by-Day Schedule' sheet")
    sheet = workbook["Day-by-Day Schedule"]
    current_day: str | None = None
    rows: list[dict[str, Any]] = []
    unknown_names: set[str] = set()

    for row_number, values in enumerate(sheet.iter_rows(values_only=True), 1):
        first = clean(values[0] if values else "")
        day_match = re.match(r"^(SATURDAY|SUNDAY|MONDAY|TUESDAY|WEDNESDAY|THURSDAY)\b", first, re.I)
        if day_match:
            current_day = day_match.group(1).title()
            continue
        if current_day is None or len(values) < 5 or not first or first == "Time Slot":
            continue
        time_match = re.fullmatch(r"(\d{2}:\d{2})\s*-\s*(\d{2}:\d{2})", first)
        if not time_match:
            continue
        name = clean(values[1])
        code = WORKBOOK_CODE_BY_NAME.get(name)
        if not code:
            unknown_names.add(name)
            continue
        section_code = clean(values[2])
        section_type = "Lecture" if section_code == "Main Section" else normalize_type(clean(values[4]))
        group_match = re.search(r"(\d+)$", section_code)
        group = group_match.group(1) if group_match else "1"
        rows.append({
            "code": code,
            "name": CANONICAL_NAME_BY_CODE.get(code, name),
            "group": group,
            "type": section_type,
            "day": current_day,
            "source": "curated-workbook",
            "sourceRow": row_number,
            **time_payload(time_match.group(1), time_match.group(2), rounded_end=True),
        })

    if unknown_names:
        raise ValueError(f"Workbook contains unmapped course titles: {sorted(unknown_names)}")
    return rows


SHEET_NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"


def first_sheet_records(path: Path) -> list[dict[str, str]]:
    """Read the first sheet of an .xlsx file as header-keyed rows (stdlib only)."""
    with zipfile.ZipFile(path) as archive:
        shared: list[str] = []
        if "xl/sharedStrings.xml" in archive.namelist():
            shared = [
                "".join(node.text or "" for node in item.iter(f"{SHEET_NS}t"))
                for item in ET.fromstring(archive.read("xl/sharedStrings.xml"))
            ]
        sheet = ET.fromstring(archive.read("xl/worksheets/sheet1.xml"))

    table: list[dict[str, str]] = []
    for row in sheet.iter(f"{SHEET_NS}row"):
        cells: dict[str, str] = {}
        for cell in row.findall(f"{SHEET_NS}c"):
            column = re.match(r"[A-Z]+", cell.get("r", "")).group()
            value = cell.find(f"{SHEET_NS}v")
            if cell.get("t") == "inlineStr":
                cells[column] = "".join(node.text or "" for node in cell.iter(f"{SHEET_NS}t"))
            elif value is not None and value.text is not None:
                cells[column] = shared[int(value.text)] if cell.get("t") == "s" else value.text
        table.append(cells)
    header = table[0]
    return [{title: cells.get(column, "").strip() for column, title in header.items()} for cells in table[1:]]


def known_course_names(catalog_paths: list[Path]) -> dict[str, str]:
    """Official names from earlier catalogs; later paths win."""
    names: dict[str, str] = {}
    for path in catalog_paths:
        for course in json.loads(path.read_text(encoding="utf-8")):
            names[course["code"]] = course["name"]
    return names


def cmp_timetable_rows(path: Path, names: dict[str, str]) -> tuple[list[dict[str, Any]], list[str]]:
    """Parse the CMP timetable export, keeping credit-hour ("C") rows only.

    The department abbreviates course names, so earlier catalogs supply them.
    """
    records = first_sheet_records(path)
    required = {"Course Name", "Course Code", "Lec/Tut", "Day", "From", "To", "room", "S/C"}
    if not records or not required <= records[0].keys():
        raise ValueError(f"CMP timetable is missing columns: {sorted(required)}")

    rows: list[dict[str, Any]] = []
    for row_number, record in enumerate(records, 2):
        if record["S/C"] != "C":
            continue
        label = re.fullmatch(r"([LT])(\d*)", record["Lec/Tut"])
        if not label or record["Day"] not in DAYS:
            raise ValueError(f"CMP timetable row {row_number} has an unexpected section or day")
        code = record["Course Code"]
        session = block_times(record["From"], record["To"])
        if record["room"]:
            session["location"] = record["room"]
        rows.append({
            "code": code,
            "name": names.get(code, record["Course Name"]),
            "group": label.group(2) or "1",
            "type": "Lecture" if label.group(1) == "L" else "Tutorial",
            "day": record["Day"],
            "source": "cmp-timetable",
            "sourceRow": row_number,
            **session,
        })

    # Two rows with one label are two alternative sections, not one section that
    # meets twice. Give the later one the next free number and report it.
    relabelled: list[str] = []
    used: set[tuple[str, str, str]] = set()
    labels = {(row["code"], row["type"], row["group"]) for row in rows}
    for row in rows:
        key = (row["code"], row["type"], row["group"])
        if key in used:
            number = 1
            while (row["code"], row["type"], str(number)) in labels:
                number += 1
            relabelled.append(
                f"{row['code']} {row['type']} {row['group']} on {row['day']} "
                f"{row['startString']} (source row {row['sourceRow']}) listed as {row['type']} {number}"
            )
            row["group"] = str(number)
            key = (row["code"], row["type"], row["group"])
            labels.add(key)
        used.add(key)
    return rows, relabelled


def hour_tsv_rows(path: Path) -> tuple[list[dict[str, Any]], list[str]]:
    """Parse a tab-separated hour table transcribed from a department sheet.

    Columns: Code, Name, DayName, BeginTime, EndTime, SessionType, then optional
    Capacity. Sections have no group number, so each course's lectures and
    tutorials are numbered in the order listed. A section that meets more than
    once on its day lists its times separated by ";" (BeginTime "11;17",
    EndTime "13;18").
    """
    lines = path.read_text(encoding="utf-8-sig").splitlines()
    header = [cell.strip() for cell in lines[0].split("\t")]
    required = ["Code", "Name", "DayName", "BeginTime", "EndTime", "SessionType"]
    if header[:6] != required:
        raise ValueError(f"{path.name} must start with columns {required}")

    rows: list[dict[str, Any]] = []
    zero_capacity: list[str] = []
    counters: Counter[tuple[str, str]] = Counter()
    for line_number, line in enumerate(lines[1:], 2):
        if not line.strip():
            continue
        record = dict(zip(header, (cell.strip() for cell in line.split("\t"))))
        code, day = record["Code"], record["DayName"]
        if not re.fullmatch(r"[A-Z]{4}\d{3}", code) or day not in DAYS:
            raise ValueError(f"{path.name} line {line_number} has an unexpected code or day")
        kind = normalize_type(record["SessionType"])
        counters[(code, kind)] += 1
        group = str(counters[(code, kind)])
        begins, ends = record["BeginTime"].split(";"), record["EndTime"].split(";")
        if len(begins) != len(ends):
            raise ValueError(f"{path.name} line {line_number} has unmatched times")
        if record.get("Capacity") == "0":
            zero_capacity.append(f"{code} {kind} {group} ({day} {begins[0]}-{ends[0]}, line {line_number})")
        for begin, end in zip(begins, ends):
            rows.append({
                "code": code,
                "name": record["Name"],
                "group": group,
                "type": kind,
                "day": day,
                "source": "hour-table",
                "sourceRow": line_number,
                **block_times(begin, end),
            })
    return rows, zero_capacity


def meeting_key(row: dict[str, Any], include_type: bool = True) -> tuple[Any, ...]:
    key_parts = [row["code"]]
    if include_type:
        key_parts.extend([row["type"], row["group"]])
    key_parts.extend([row["day"], row["startString"], row["endString"]])
    return tuple(key_parts)


def merge_rows(sources: Iterable[list[dict[str, Any]]]) -> tuple[list[dict[str, Any]], Counter[str]]:
    merged: list[dict[str, Any]] = []
    exact_seen: set[tuple[Any, ...]] = set()
    meeting_seen: dict[tuple[Any, ...], int] = {}
    section_seen: dict[tuple[str, str, str], int] = {}
    stats: Counter[str] = Counter()

    for source_priority, rows in enumerate(sources):
        for row in rows:
            exact_key = meeting_key(row)
            loose_key = meeting_key(row, include_type=False)
            section_key = (row["code"], row["type"], row["group"])
            if exact_key in exact_seen:
                stats[f"{row['source']}:duplicate"] += 1
                continue
            if section_key in section_seen and section_seen[section_key] < source_priority:
                stats[f"{row['source']}:section-conflict"] += 1
                continue
            # A higher-priority source may classify a meeting more accurately
            # (notably graduation projects in the workbook). Do not add a second
            # section solely because the lower-priority source's type differs.
            if loose_key in meeting_seen and meeting_seen[loose_key] < source_priority:
                stats[f"{row['source']}:type-conflict"] += 1
                continue
            exact_seen.add(exact_key)
            meeting_seen.setdefault(loose_key, source_priority)
            section_seen.setdefault(section_key, source_priority)
            merged.append(row)
            stats[f"{row['source']}:accepted"] += 1
    return merged, stats


def build_courses(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    courses: dict[str, dict[str, Any]] = {}
    sections: dict[tuple[str, str, str], dict[str, Any]] = {}

    for row in rows:
        course = courses.setdefault(row["code"], {
            "code": row["code"],
            "name": CANONICAL_NAME_BY_CODE.get(row["code"], row["name"]),
            "sections": [],
            "isMTHS": row["code"].startswith("MTHS"),
        })
        section_key = (row["code"], row["type"], row["group"])
        if section_key not in sections:
            type_slug = {"Lecture": "lec", "Tutorial": "tut", "Laboratory": "lab"}[row["type"]]
            section = {
                "id": f"{row['code']}-{type_slug}-{row['group']}",
                "legacyIds": [],
                "courseCode": row["code"],
                "type": row["type"],
                "group": row["group"],
                "sessions": [],
            }
            sections[section_key] = section
            course["sections"].append(section)
        section = sections[section_key]
        legacy_id = (
            f"{row['code']}-{row['type']}-{row['group']}-{row['day']}-"
            f"{row['startString'].lstrip('0')}-{row['endString'].lstrip('0')}"
        )
        if legacy_id not in section["legacyIds"]:
            section["legacyIds"].append(legacy_id)
        session = {
            "day": row["day"],
            "startHour": row["startHour"],
            "endHour": row["endHour"],
            "startString": row["startString"],
            "endString": row["endString"],
        }
        if row.get("location"):
            session["location"] = row["location"]
        if session not in section["sessions"]:
            section["sessions"].append(session)

    for course in courses.values():
        course["sections"].sort(key=lambda section: (section["type"], section["group"], section["id"]))
        for section in course["sections"]:
            section["sessions"].sort(key=lambda item: (item["day"], item["startHour"], item["endHour"]))
    return sorted(courses.values(), key=lambda course: course["code"])


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--portal", type=Path)
    parser.add_argument("--pdf", type=Path)
    parser.add_argument("--workbook", type=Path)
    parser.add_argument("--cmp-timetable", type=Path)
    parser.add_argument("--hour-table", type=Path, action="append", default=[],
                        help="tab-separated hour table without group numbers (repeatable)")
    parser.add_argument("--names-from", type=Path, action="append", default=[],
                        help="earlier catalog JSON that supplies full course names (repeatable)")
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--metadata", required=True, type=Path)
    parser.add_argument("--semester-id", required=True)
    parser.add_argument("--semester-label", required=True)
    parser.add_argument("--imported-at", default=datetime.now(timezone.utc).isoformat())
    args = parser.parse_args()

    if not (args.portal or args.pdf or args.workbook or args.cmp_timetable or args.hour_table):
        parser.error("supply at least one source file")

    parsed: list[tuple[Path, list[dict[str, Any]]]] = []
    relabelled: list[str] = []
    zero_capacity: list[str] = []
    if args.portal:
        parsed.append((args.portal, portal_rows(args.portal)))
    if args.pdf:
        parsed.append((args.pdf, pdf_rows(args.pdf)))
    if args.workbook:
        parsed.append((args.workbook, workbook_rows(args.workbook)))
    if args.cmp_timetable:
        timetable, relabelled = cmp_timetable_rows(args.cmp_timetable, known_course_names(args.names_from))
        parsed.append((args.cmp_timetable, timetable))
    for table_path in args.hour_table:
        table_rows, table_zero = hour_tsv_rows(table_path)
        parsed.append((table_path, table_rows))
        zero_capacity.extend(table_zero)
    for path, rows in parsed:
        if not rows:
            raise ValueError(f"No course rows found in {path.name}")
    merged, merge_stats = merge_rows([rows for _, rows in parsed])
    courses = build_courses(merged)

    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.metadata.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(courses, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    metadata = {
        "semesterId": args.semester_id,
        "semesterLabel": args.semester_label,
        "importedAt": args.imported_at,
        "courseCount": len(courses),
        "sectionCount": sum(len(course["sections"]) for course in courses),
        "sessionCount": sum(len(section["sessions"]) for course in courses for section in course["sections"]),
        "sources": [
            {"name": path.name, "sha256": sha256(path), "parsedRows": len(rows)}
            for path, rows in parsed
        ],
        "mergeStats": dict(sorted(merge_stats.items())),
        "courseCodeReferences": [
            "https://eng.cu.edu.eg/wp-content/uploads/credituser/2015/CUFE_STEP_2023BYLAWS_CCE_V1-R-op.pdf",
            "https://eng.cu.edu.eg/wp-content/uploads/credituser/2015/FA25-ADM_AN_009-final-fall-205-v_5.pdf",
        ] if args.workbook else [],
        **({"relabelledSections": relabelled} if relabelled else {}),
        **({"zeroCapacitySections": zero_capacity} if zero_capacity else {}),
    }
    args.metadata.write_text(json.dumps(metadata, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({
        "courses": metadata["courseCount"],
        "sections": metadata["sectionCount"],
        "sessions": metadata["sessionCount"],
        "mergeStats": metadata["mergeStats"],
        "relabelledSections": relabelled,
        "zeroCapacitySections": zero_capacity,
    }, indent=2))


if __name__ == "__main__":
    main()
