package com.hsr.dto;

import com.hsr.constant.Domains;
import java.util.List;
import java.util.Map;

/** 查票 / 车次 / 座位图 DTO（字段对齐前端 TrainSearchItem / seatMap） */
public final class TrainDtos {

    private TrainDtos() {}

    public record StopDto(String name, String arr, String dep) {}

    /** 查票结果：{ a, b, date, list } */
    public record SearchResult(int a, int b, String date, List<TrainItem> list) {}

    /** 车次搜索项（与前端逐字段一致；priceByCls / freeByCls 按所选区间计算） */
    public record TrainItem(String no, String status, List<StopDto> stops,
                            Map<String, double[]> price,
                            Map<String, Double> priceByCls,
                            Map<String, Integer> freeByCls) {}

    /** 席别可售情况：{ price, free } */
    public record ClsAvail(double price, int free) {}

    /** 座位图：{ car, rows, seats, date } */
    public record SeatMapDto(String car, Domains.SeatRows rows, List<SeatCell> seats, String date) {}

    /** 单个座位：{ code, free, tip }；tip 为多行悬停明细文本 */
    public record SeatCell(String code, boolean free, String tip) {}
}
