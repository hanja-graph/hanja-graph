#!/usr/bin/env python3
"""Regenerate src/assets/sources/unihan/hanja_readings.sql from Unihan.

Source: Unihan_Readings.txt from https://unicode.org/Public/UCD/latest/ucd/Unihan.zip
(the repo root keeps an extracted copy under Unihan/).

Inclusion rule (explicit, documented): a codepoint is included iff it has at
least one of the six Unihan reading properties mapped into the table:

    kHangul        -> korean_hangul
    kJapaneseOn    -> japanese_on
    kJapaneseKun   -> japanese_kun
    kMandarin      -> chinese_mandarin
    kVietnamese    -> vietnamese
    kDefinition    -> definition

Rows are sorted by codepoint. Single quotes inside values are escaped by
doubling them (SQL standard). The output keeps the same shape as before:
license header, an embedded CREATE TABLE IF NOT EXISTS, and one giant
INSERT statement.

Usage:
    python3 data-raw/unihan/generate_hanja_readings.py [Unihan_Readings.txt]

With no argument the script reads Unihan/Unihan_Readings.txt relative to the
repository root and writes src/assets/sources/unihan/hanja_readings.sql.
"""
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_SOURCE = REPO_ROOT / "Unihan" / "Unihan_Readings.txt"
OUTPUT = REPO_ROOT / "src" / "assets" / "sources" / "unihan" / "hanja_readings.sql"

# Unihan property -> table column, in column order.
PROPERTIES = [
    ("kHangul", "korean_hangul"),
    ("kJapaneseOn", "japanese_on"),
    ("kJapaneseKun", "japanese_kun"),
    ("kMandarin", "chinese_mandarin"),
    ("kVietnamese", "vietnamese"),
    ("kDefinition", "definition"),
]

LICENSE_HEADER = """\
-- This data is normalized from Unihan.
-- Retrieved from https://unicode.org/Public/UCD/latest/ucd/Unihan.zip
-- Distributed under the Unihan license:
-- https://www.unicode.org/license.txt
-- Reproduced below
-- Copyright © 1991-2026 Unicode, Inc.
-- 
-- NOTICE TO USER: Carefully read the following legal agreement. BY
-- DOWNLOADING, INSTALLING, COPYING OR OTHERWISE USING DATA FILES, AND/OR
-- SOFTWARE, YOU UNEQUIVOCALLY ACCEPT, AND AGREE TO BE BOUND BY, ALL OF THE
-- TERMS AND CONDITIONS OF THIS AGREEMENT. IF YOU DO NOT AGREE, DO NOT
-- DOWNLOAD, INSTALL, COPY, DISTRIBUTE OR USE THE DATA FILES OR SOFTWARE.
-- 
-- Permission is hereby granted, free of charge, to any person obtaining a
-- copy of data files and any associated documentation (the "Data Files") or
-- software and any associated documentation (the "Software") to deal in the
-- Data Files or Software without restriction, including without limitation
-- the rights to use, copy, modify, merge, publish, distribute, and/or sell
-- copies of the Data Files or Software, and to permit persons to whom the
-- Data Files or Software are furnished to do so, provided that either (a)
-- this copyright and permission notice appear with all copies of the Data
-- Files or Software, or (b) this copyright and permission notice appear in
-- associated Documentation.
-- 
-- THE DATA FILES AND SOFTWARE ARE PROVIDED "AS IS", WITHOUT WARRANTY OF ANY
-- KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
-- MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT OF
-- THIRD PARTY RIGHTS.
-- 
-- IN NO EVENT SHALL THE COPYRIGHT HOLDER OR HOLDERS INCLUDED IN THIS NOTICE
-- BE LIABLE FOR ANY CLAIM, OR ANY SPECIAL INDIRECT OR CONSEQUENTIAL DAMAGES,
-- OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS,
-- WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION,
-- ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THE DATA
-- FILES OR SOFTWARE.
-- 
-- Except as contained in this notice, the name of a copyright holder shall
-- not be used in advertising or otherwise to promote the sale, use or other
-- dealings in these Data Files or Software without prior written
-- authorization of the copyright holder.
"""


def parse_unihan(path: Path) -> dict[str, dict[str, str]]:
    """Return codepoint -> {property: value} for the reading properties."""
    wanted = {prop for prop, _ in PROPERTIES}
    readings: dict[str, dict[str, str]] = {}
    with path.open(encoding="utf-8") as handle:
        for line in handle:
            if line.startswith("#") or line.startswith("@"):
                continue
            parts = line.rstrip("\n").split("\t")
            if len(parts) != 3:
                continue
            codepoint, prop, value = parts
            if prop in wanted:
                readings.setdefault(codepoint, {})[prop] = value
    return readings


def sql_literal(value: str | None) -> str:
    if value is None:
        return "NULL"
    return "'" + value.replace("'", "''") + "'"


def main() -> None:
    source = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_SOURCE
    if not source.exists():
        sys.exit(f"Unihan readings file not found: {source}")
    readings = parse_unihan(source)

    included = sorted(
        codepoint
        for codepoint, props in readings.items()
        if any(prop in props for prop, _ in PROPERTIES)
    )

    columns = [column for _, column in PROPERTIES]
    lines = [LICENSE_HEADER]
    columns_sql = ",\n".join(f"  {column} TEXT" for column in columns)
    lines.append(
        "CREATE TABLE IF NOT EXISTS hanja_readings (\n"
        "  codepoint TEXT PRIMARY KEY,\n"
        + columns_sql
        + "\n);\n"
    )
    lines.append(
        "INSERT INTO hanja_readings (codepoint, "
        + ", ".join(columns)
        + ") VALUES\n"
    )
    row_strings = []
    for codepoint in included:
        props = readings[codepoint]
        values = ", ".join(sql_literal(props.get(prop)) for prop, _ in PROPERTIES)
        row_strings.append(f"({sql_literal(codepoint)}, {values})")
    lines.append(",\n".join(row_strings) + ";\n")

    OUTPUT.write_text("".join(lines), encoding="utf-8")
    total_vn = sum(1 for props in readings.values() if "kVietnamese" in props)
    print(f"Wrote {len(included)} rows to {OUTPUT}")
    print(f"  (codepoints with kVietnamese: {total_vn})")


if __name__ == "__main__":
    main()