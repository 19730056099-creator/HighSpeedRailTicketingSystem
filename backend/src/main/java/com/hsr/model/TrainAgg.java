package com.hsr.model;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * 车次聚合（train + train_stop + train_price 三表拼装）。
 * price 形如 { "二等座": [184.5, 259.0, 219.0], ... }，数组下标=区段号。
 * 与前端 TrainSearchItem 的 no/status/stops/price 字段一致。
 */
public class TrainAgg {

    private Long id;
    private String no;
    private String status;
    private List<Stop> stops = new ArrayList<>();
    private Map<String, double[]> price;   // cls -> 每区段单价

    public record Stop(String name, String arr, String dep) {}

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }
    public String getNo() { return no; }
    public void setNo(String no) { this.no = no; }
    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }
    public List<Stop> getStops() { return stops; }
    public void setStops(List<Stop> stops) { this.stops = stops; }
    public Map<String, double[]> getPrice() { return price; }
    public void setPrice(Map<String, double[]> price) { this.price = price; }

    /** 站名，越界返回空串 */
    public String stopName(int i) {
        return (i >= 0 && i < stops.size()) ? stops.get(i).name() : "";
    }

    /** 站名 → 该车局部站序；不存在返回 -1（查票/改签的区间覆盖判定用，BUG-11） */
    public int stopIndex(String name) {
        for (int i = 0; i < stops.size(); i++) {
            if (stops.get(i).name().equals(name)) return i;
        }
        return -1;
    }

    /** 某站出发时刻（首站用 dep，末站无 dep 用 arr） */
    public String stopDep(int i) {
        Stop s = stops.get(i);
        return s.dep() != null ? s.dep() : s.arr();
    }
}
