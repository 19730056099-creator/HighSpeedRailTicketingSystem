#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""全国铁路数据导入脚本（作业 1 第 3 题）。

把 backend/data/national/ 下的两份全国数据快照导入 MySQL 三张表：
  1) rail_station         <- 12306 官方站名表 station_name.js.gz（3,423 个车站）
  2) national_train       <- 12306 车次详情快照 train_detail_*.json.gz（10,810 个车次）
  3) national_train_stop  <- 车次详情的经停站明细（103,274 条）

用法（在仓库任意目录）：
    python3 backend/scripts/import_national_data.py

数据库连接优先取环境变量 DB_HOST/DB_PORT/DB_NAME/DB_USER/DB_PASSWORD，
未设置时自动读取 backend/.env（与后端 Spring Boot 同源，不把密码写进代码）。
也可显式传参：
    python3 backend/scripts/import_national_data.py --host 127.0.0.1 --port 3306 \
        --database hsr_ticketing --user hsr_app --password '***'

脚本幂等：每次先 TRUNCATE 三张全国数据表再整批写入；不会触碰核心业务表
（user/passenger/train/train_stop/train_price/orders/seat_occupancy/waitlist/op_log）。
依赖本机 mysql 命令行客户端（无需 Python 第三方库）。
"""
from __future__ import annotations

import argparse
import datetime as _dt
import gzip
import json
import os
import re
import subprocess
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
DEFAULT_DATA_DIR = BACKEND_DIR / "data" / "national"
SCHEMA_FILE = BACKEND_DIR / "src" / "main" / "resources" / "schema.sql"
ENV_FILE = BACKEND_DIR / ".env"

TIME_RE = re.compile(r"^\d{1,2}:\d{2}$")
BATCH_TRAIN = 400
BATCH_STOP = 800
BATCH_STATION = 800


def parse_env_file(path: Path) -> dict[str, str]:
    """读取 KEY=VALUE 形式的 .env（忽略注释与空行，去掉成对引号）。"""
    out: dict[str, str] = {}
    if not path.exists():
        return out
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        k, v = k.strip(), v.strip()
        if len(v) >= 2 and v[0] == v[-1] and v[0] in ("'", '"'):
            v = v[1:-1]
        out[k] = v
    return out


def sql_str(value) -> str:
    if value is None:
        return "NULL"
    if isinstance(value, bool):
        return "1" if value else "0"
    if isinstance(value, (int, float)):
        return str(value)
    s = str(value)
    s = s.replace("\\", "\\\\").replace("'", "\\'").replace("\n", "\\n").replace("\r", "\\r")
    return "'" + s + "'"


def norm_time(value):
    """把 12306 的 'HH:mm' 规范成 5 位；'----' / 空 → None。"""
    if value is None:
        return None
    s = str(value).strip()
    if not s or s == "----":
        return None
    if TIME_RE.match(s):
        h, m = s.split(":")
        return f"{int(h):02d}:{m}"
    return None


def norm_running(value):
    if value is None:
        return None
    s = str(value).strip()
    return s if re.match(r"^\d{1,3}:\d{2}$", s) else None


def load_gz_text(path: Path) -> str:
    if path.suffix == ".gz":
        with gzip.open(path, "rt", encoding="utf-8") as f:
            return f.read()
    return path.read_text(encoding="utf-8")


def find_train_detail_file(data_dir: Path) -> Path:
    candidates = sorted(data_dir.glob("train_detail_*.json.gz")) + sorted(
        data_dir.glob("train_detail_*.json")
    )
    if not candidates:
        raise SystemExit(f"未找到 train_detail_*.json(.gz)，目录：{data_dir}")
    return candidates[-1]  # 文件名带日期 YYYYMMDD，取最新


def parse_stations(data_dir: Path):
    path = data_dir / "station_name.js.gz"
    if not path.exists():
        path = data_dir / "station_name.js"
    if not path.exists():
        raise SystemExit(f"未找到 station_name.js(.gz)，目录：{data_dir}")
    raw = load_gz_text(path)
    m = re.search(r"'(.*)'", raw, re.S)
    if not m:
        raise SystemExit("station_name.js 格式不符合预期（未找到引号包裹的数据串）")
    rows = []
    seen_codes = set()
    seen_names = set()
    for chunk in m.group(1).split("@"):
        if not chunk.strip():
            continue
        f = chunk.split("|")
        if len(f) < 8:
            continue
        name, telecode = f[1].strip(), f[2].strip()
        if not name or not telecode or telecode in seen_codes or name in seen_names:
            continue
        seen_codes.add(telecode)
        seen_names.add(name)
        rows.append(
            {
                "id": len(rows) + 1,
                "telecode": telecode,
                "name": name,
                "pinyin": f[3].strip() or None,
                "pinyin_abbr": f[0].strip() or None,
                "initial": f[4].strip() or None,
                "city_code": f[6].strip() or None,
                "city_name": f[7].strip() or None,
                "seq": int(f[5]) if f[5].strip().isdigit() else None,
            }
        )
    return rows


def parse_trains(data_dir: Path):
    path = find_train_detail_file(data_dir)
    m = re.search(r"(\d{8})", path.name)
    snapshot_date = m.group(1) if m else ""
    with gzip.open(path, "rt", encoding="utf-8") if path.suffix == ".gz" else path.open(
        "r", encoding="utf-8"
    ) as f:
        raw = json.load(f)
    if not isinstance(raw, list):
        raise SystemExit("train_detail 文件格式不符合预期（应为 JSON 数组）")

    trains, stops = [], []
    stop_id = 0
    seen_no = set()
    for t in raw:
        data = t.get("data") or []
        if not data:
            continue
        train_no = str(t.get("train_no") or "").strip()
        if not train_no or train_no in seen_no:
            continue
        seen_no.add(train_no)
        code = str(t.get("station_train_codes") or "").strip()
        if not code:
            code = str(data[0].get("station_train_code") or "").strip()
        if not code:
            continue
        first, last = data[0], data[-1]
        start_station = str(first.get("station_name") or first.get("start_station_name") or "").strip()
        end_station = str(last.get("station_name") or first.get("end_station_name") or "").strip()
        if not start_station or not end_station:
            continue
        train_id = len(trains) + 1
        trains.append(
            {
                "id": train_id,
                "train_no": train_no,
                "code": code,
                "primary_code": code.split("/")[0].strip(),
                "train_class": first.get("train_class_name") or None,
                "start_station": start_station,
                "end_station": end_station,
                "start_time": norm_time(first.get("start_time")),
                "end_time": norm_time(last.get("arrive_time")),
                "stop_count": len(data),
                "running_time": norm_running(last.get("running_time")),
                "source_date": snapshot_date,
            }
        )
        for i, s in enumerate(data):
            stop_id += 1
            name = str(s.get("station_name") or "").strip()
            if not name:
                continue
            day_diff = s.get("arrive_day_diff")
            try:
                day_diff = int(day_diff) if day_diff is not None and str(day_diff).strip() != "" else 0
            except ValueError:
                day_diff = 0
            stops.append(
                {
                    "id": stop_id,
                    "train_id": train_id,
                    "seq": i + 1,
                    "station_name": name,
                    "station_no": (str(s.get("station_no")).strip() or None) if s.get("station_no") is not None else None,
                    "arrive_day": s.get("arrive_day_str") or None,
                    "arrive_day_diff": day_diff,
                    "arr_time": norm_time(s.get("arrive_time")) if i > 0 else None,
                    "dep_time": norm_time(s.get("start_time")) if i < len(data) - 1 else None,
                    "running_time": norm_running(s.get("running_time")),
                    "is_start": 1 if i == 0 else 0,
                }
            )
    return trains, stops, snapshot_date


def chunks(seq, n):
    for i in range(0, len(seq), n):
        yield seq[i : i + n]


def build_import_sql(stations, trains, stops, station_date: str) -> str:
    parts: list[str] = [
        "SET NAMES utf8mb4;",
        "SET autocommit=0;",
        "SET unique_checks=0;",
        "SET foreign_key_checks=0;",
        "TRUNCATE TABLE national_train_stop;",
        "TRUNCATE TABLE national_train;",
        "TRUNCATE TABLE rail_station;",
    ]

    for batch in chunks(stations, BATCH_STATION):
        vals = ",".join(
            "("
            + ",".join(
                x
                for x in (
                    str(r["id"]),
                    sql_str(r["telecode"]),
                    sql_str(r["name"]),
                    sql_str(r["pinyin"]),
                    sql_str(r["pinyin_abbr"]),
                    sql_str(r["initial"]),
                    sql_str(r["city_code"]),
                    sql_str(r["city_name"]),
                    "NULL" if r["seq"] is None else str(r["seq"]),
                    sql_str("12306-station_name.js"),
                    sql_str(station_date),
                )
            )
            + ")"
            for r in batch
        )
        parts.append(
            "INSERT INTO rail_station (id,telecode,name,pinyin,pinyin_abbr,initial,city_code,city_name,seq,source,source_date) VALUES "
            + vals
            + ";"
        )

    for batch in chunks(trains, BATCH_TRAIN):
        vals = ",".join(
            "("
            + ",".join(
                (
                    str(r["id"]),
                    sql_str(r["train_no"]),
                    sql_str(r["code"]),
                    sql_str(r["primary_code"]),
                    sql_str(r["train_class"]),
                    sql_str(r["start_station"]),
                    sql_str(r["end_station"]),
                    sql_str(r["start_time"]),
                    sql_str(r["end_time"]),
                    str(r["stop_count"]),
                    sql_str(r["running_time"]),
                    sql_str("12306-train-detail"),
                    sql_str(r["source_date"]),
                )
            )
            + ")"
            for r in batch
        )
        parts.append(
            "INSERT INTO national_train (id,train_no,code,primary_code,train_class,start_station,end_station,start_time,end_time,stop_count,running_time,source,source_date) VALUES "
            + vals
            + ";"
        )

    for batch in chunks(stops, BATCH_STOP):
        vals = ",".join(
            "("
            + ",".join(
                (
                    str(r["id"]),
                    str(r["train_id"]),
                    str(r["seq"]),
                    sql_str(r["station_name"]),
                    sql_str(r["station_no"]),
                    sql_str(r["arrive_day"]),
                    str(r["arrive_day_diff"]),
                    sql_str(r["arr_time"]),
                    sql_str(r["dep_time"]),
                    sql_str(r["running_time"]),
                    str(r["is_start"]),
                )
            )
            + ")"
            for r in batch
        )
        parts.append(
            "INSERT INTO national_train_stop (id,train_id,seq,station_name,station_no,arrive_day,arrive_day_diff,arr_time,dep_time,running_time,is_start) VALUES "
            + vals
            + ";"
        )

    parts.append("COMMIT;")
    parts.append("SET unique_checks=1;")
    parts.append("SET foreign_key_checks=1;")
    return "\n".join(parts) + "\n"


def run_mysql(cfg: dict[str, str], sql: str | None = None, query: str | None = None):
    cmd = [
        "mysql",
        "--protocol=TCP",
        "-h",
        cfg["host"],
        "-P",
        str(cfg["port"]),
        "-u",
        cfg["user"],
        "--default-character-set=utf8mb4",
        "--connect-timeout=10",
    ]
    if query is not None:
        cmd += ["-N", "-B", "-e", query, cfg["name"]]
    else:
        cmd += [cfg["name"]]
    env = os.environ.copy()
    env["MYSQL_PWD"] = cfg["password"]
    p = subprocess.run(
        cmd,
        input=sql,
        text=True,
        encoding="utf-8",
        capture_output=True,
        env=env,
    )
    if p.returncode != 0:
        sys.stderr.write(p.stderr or p.stdout or "mysql 执行失败\n")
        raise SystemExit(p.returncode)
    return p.stdout.strip()


def main():
    ap = argparse.ArgumentParser(description="导入全国 12306 车站/车次/经停站数据到 MySQL")
    ap.add_argument("--host", default=os.environ.get("DB_HOST"))
    ap.add_argument("--port", default=os.environ.get("DB_PORT"))
    ap.add_argument("--database", default=os.environ.get("DB_NAME"))
    ap.add_argument("--user", default=os.environ.get("DB_USER"))
    ap.add_argument("--password", default=os.environ.get("DB_PASSWORD"))
    ap.add_argument("--data-dir", default=str(DEFAULT_DATA_DIR))
    args = ap.parse_args()

    env_file = parse_env_file(ENV_FILE)
    cfg = {
        "host": args.host or env_file.get("DB_HOST") or "127.0.0.1",
        "port": args.port or env_file.get("DB_PORT") or "3306",
        "name": args.database or env_file.get("DB_NAME") or "hsr_ticketing",
        "user": args.user or env_file.get("DB_USER") or "hsr_app",
        "password": args.password if args.password is not None else (env_file.get("DB_PASSWORD") or ""),
    }

    data_dir = Path(args.data_dir)
    print("==> 读取全国车站数据 ...")
    stations = parse_stations(data_dir)
    print(f"    车站 {len(stations)} 条")

    print("==> 读取全国车次时刻表数据 ...")
    trains, stops, snapshot_date = parse_trains(data_dir)
    print(f"    车次 {len(trains)} 条，经停站 {len(stops)} 条（快照日期 {snapshot_date or '未知'}）")

    station_date = _dt.date.today().strftime("%Y%m%d")
    print(f"==> 执行 schema.sql（幂等建表，目标库 {cfg['name']}） ...")
    run_mysql(cfg, sql=SCHEMA_FILE.read_text(encoding="utf-8"))

    print("==> 生成并执行导入 SQL ...")
    sql = build_import_sql(stations, trains, stops, station_date)
    run_mysql(cfg, sql=sql)
    print(f"    SQL 字符数约 {len(sql):,}")

    print("==> 导入结果核对：")
    checks = [
        ("rail_station", "SELECT COUNT(*) FROM rail_station"),
        ("national_train", "SELECT COUNT(*) FROM national_train"),
        ("national_train_stop", "SELECT COUNT(*) FROM national_train_stop"),
        ("覆盖城市数(车站表)", "SELECT COUNT(DISTINCT city_name) FROM rail_station WHERE city_name IS NOT NULL AND city_name<>''"),
        ("车次类型分布", "SELECT CONCAT_WS(' / ', train_class, COUNT(*)) FROM national_train GROUP BY train_class ORDER BY COUNT(*) DESC"),
        ("样例车次 G1", "SELECT code, start_station, start_time, end_station, end_time, stop_count FROM national_train WHERE primary_code='G1' ORDER BY id LIMIT 1"),
        ("样例 G1 经停", "SELECT GROUP_CONCAT(CONCAT(seq,'.',station_name,IFNULL(CONCAT('(',arr_time,'/',dep_time,')'),'')) ORDER BY seq SEPARATOR ' -> ') FROM national_train_stop WHERE train_id=(SELECT id FROM national_train WHERE primary_code='G1' ORDER BY id LIMIT 1)"),
    ]
    for label, q in checks:
        rows = run_mysql(cfg, query=q)
        if label in ("覆盖城市数(车站表)",) or label.startswith("样例"):
            print(f"    {label}: {rows}")
        elif label == "车次类型分布":
            print(f"    {label}: " + rows.replace("\n", " | "))
        else:
            print(f"    {label}: {rows}")
    print("==> 全国数据导入完成。")


if __name__ == "__main__":
    main()
