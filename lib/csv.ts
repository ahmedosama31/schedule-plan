// Spreadsheets run cells that start with these characters as formulas.
const FORMULA_PREFIX = /^[=+\-@\t\r]/;

const escapeCell = (value: unknown) => {
    const text = String(value ?? '');
    const safe = FORMULA_PREFIX.test(text) ? `'${text}` : text;
    return `"${safe.replace(/"/g, '""')}"`;
};

export const toCsv = (rows: Record<string, unknown>[]): string => {
    const headers = Object.keys(rows[0] || {});
    return [
        headers.join(','),
        ...rows.map(row => headers.map(header => escapeCell(row[header])).join(','))
    ].join('\n');
};
