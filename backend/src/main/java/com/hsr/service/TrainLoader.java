package com.hsr.service;

import com.hsr.mapper.TrainMapper;
import com.hsr.model.TrainAgg;
import org.springframework.stereotype.Component;

import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 车次聚合装载与时间换算（train + train_stop + train_price → TrainAgg）。
 */
@Component
public class TrainLoader {

    private final TrainMapper trainMapper;

    public TrainLoader(TrainMapper trainMapper) {
        this.trainMapper = trainMapper;
    }

    /** 装载某车次聚合（经停 + 票价），不存在返回 null */
    public TrainAgg loadByNo(String no) {
        TrainAgg t = trainMapper.selectByNo(no);
        return t == null ? null : fill(t);
    }

    public TrainAgg loadById(Long id) {
        TrainAgg t = trainMapper.selectById(id);
        return t == null ? null : fill(t);
    }

    /** 全部车次（管理端） */
    public List<TrainAgg> loadAll() {
        List<TrainAgg> all = trainMapper.selectAll();
        for (TrainAgg t : all) {
            fill(t);
        }
        return all;
    }

    private TrainAgg fill(TrainAgg t) {
        t.setStops(trainMapper.selectStops(t.getId()));
        Map<String, double[]> price = new LinkedHashMap<>();
        for (Map<String, Object> row : trainMapper.selectPrices(t.getId())) {
            String cls = (String) row.get("cls");
            int seg = ((Number) row.get("seg")).intValue();
            double p = ((Number) row.get("price")).doubleValue();
            double[] arr = price.computeIfAbsent(cls, k -> new double[t.getStops().size() - 1]);
            arr[seg] = p;
        }
        t.setPrice(price);
        return t;
    }

    /** 乘车日期 + 车次某站出发时刻 → 当日毫秒时间戳（退票分档 / 列表展示用） */
    public static long departAt(String date, TrainAgg t, int a) {
        String hm = t.getStops().get(a).dep() != null ? t.getStops().get(a).dep() : t.getStops().get(a).arr();
        String[] parts = hm.split(":");
        LocalDate d = LocalDate.parse(date);
        return d.atTime(LocalTime.of(Integer.parseInt(parts[0]), Integer.parseInt(parts[1])))
                .atZone(ZoneId.systemDefault()).toInstant().toEpochMilli();
    }

    /** 毫秒时间戳 → YYYY-MM-DD */
    public static String dateOf(long ms) {
        return LocalDate.ofInstant(java.time.Instant.ofEpochMilli(ms), ZoneId.systemDefault()).toString();
    }

    /** 某日期字符串的 0 点毫秒 */
    public static long dayStart(String date) {
        return LocalDate.parse(date).atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli();
    }
}
