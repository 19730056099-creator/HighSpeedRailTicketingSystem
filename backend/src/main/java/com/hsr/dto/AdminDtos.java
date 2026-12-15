package com.hsr.dto;

import java.util.List;

/** 管理端 DTO（座位区间占用表 / 运营看板 / 车次编辑） */
public final class AdminDtos {

    private AdminDtos() {}

    /* ---- 车次编辑（A2） ---- */

    public record SaveTrainReq(String no, List<TrainDtos.StopDto> stops,
                               java.util.Map<String, double[]> price) {}

    /* ---- 座位区间占用表（A4，答辩核心证据） ---- */

    /** { segs, rows } */
    public record SeatOccResult(List<Seg> segs, List<OccRowDto> rows) {}

    /** 一段区段：{ i, from, to } */
    public record Seg(int i, String from, String to) {}

    /** 一行：{ seat, car, cells, used } */
    public record OccRowDto(String seat, String car, List<Object> cells, int used) {}

    /** 占用记录（rec 型 cell 的内容）：{ s, e, by, order, orderId, status } */
    public record OccRecDto(int s, int e, String by, String order, String orderId, String status) {}

    /** rec 型单元格：记录起始段 */
    public record RecCell(String type, OccRecDto rec, int span, boolean dead,
                          String fromName, String toName) {
        public RecCell(OccRecDto rec, int span, boolean dead, String fromName, String toName) {
            this("rec", rec, span, dead, fromName, toName);
        }
    }

    /** cont 型单元格：跨段记录的后续段 */
    public record ContCell(String type, String from, boolean dead) {
        public ContCell(String from, boolean dead) { this("cont", from, dead); }
    }

    /** none 型单元格：无人占用 */
    public record NoneCell(String type) {
        public NoneCell() { this("none"); }
    }

    /* ---- 运营看板（A5） ---- */

    /** { kpis, heat, top, todayOrders } */
    public record DashboardDto(List<Kpi> kpis, Heat heat,
                               List<List<Object>> top, List<OrderDtos.OrderDto> todayOrders) {}

    public record Kpi(String k, String v, String s) {}

    /** 热力图：车次 × 日期的上座率百分比 */
    public record Heat(List<String> trains, List<String> days, int[][] rows) {}

    /* ---- 通用 ---- */

    /** 车次状态切换请求 */
    public record TrainStatusReq(String status) {}
}
