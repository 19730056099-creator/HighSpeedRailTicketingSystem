package com.hsr.constant;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 领域常量：车站、席别、座位排布。
 * 与前端 frontend/src/rules.js、utils.js 的 SEAT_ROWS / STATIONS / CLASSES 完全一致，
 * 保证座位图、占用表两边口径相同。
 */
public final class Domains {

    private Domains() {}

    /** 演示线路：北京(0) → 济南(1) → 南京(2) → 上海(3) */
    public static final List<String> STATIONS = List.of("北京", "济南", "南京", "上海");

    /** 三种席别 */
    public static final List<String> CLASSES = List.of("二等座", "一等座", "商务座");

    /** 各席别座位排布：排号区间 + 列。座位号 = 排号两位 + 列，如 05A */
    public static final Map<String, SeatRows> SEAT_ROWS;

    static {
        Map<String, SeatRows> m = new LinkedHashMap<>();
        m.put("二等座", new SeatRows(5, 10, List.of("A", "B", "C", "D")));
        m.put("一等座", new SeatRows(1, 4, List.of("A", "B", "C", "D")));
        m.put("商务座", new SeatRows(1, 3, List.of("A", "B", "C")));
        SEAT_ROWS = Map.copyOf(m);
    }

    /** 席别的车厢号（演示口径：二等座 3 车、一等座 1 车、商务座 2 车） */
    public static String seatCar(String cls) {
        return switch (cls) {
            case "二等座" -> "3车";
            case "一等座" -> "1车";
            case "商务座" -> "2车";
            default -> "0车";
        };
    }

    /** 某席别的全部座位号列表（如 05A..10D，共 24 个） */
    public static List<String> seatList(String cls) {
        SeatRows r = SEAT_ROWS.get(cls);
        List<String> out = new ArrayList<>();
        if (r == null) return out;
        for (int i = r.from(); i <= r.to(); i++) {
            for (String c : r.cols()) {
                out.add(String.format("%02d%s", i, c));
            }
        }
        return out;
    }

    /** 完整座位名：车厢 + 座位号（如 3车05A） */
    public static String fullSeat(String cls, String seat) {
        return seatCar(cls) + seat;
    }

    /** 某席别座位总数 */
    public static int seatCount(String cls) {
        return seatList(cls).size();
    }

    /** 站名 → 站序；找不到（含 null）返回 -1——List.of 的 indexOf(null) 会抛 NPE，先兑住（BUG-18） */
    public static int stationIndex(String name) {
        return name == null ? -1 : STATIONS.indexOf(name);
    }

    /** 站序 → 站名；越界返回空串 */
    public static String stationName(int i) {
        return (i >= 0 && i < STATIONS.size()) ? STATIONS.get(i) : "";
    }

    public record SeatRows(int from, int to, List<String> cols) {}
}
