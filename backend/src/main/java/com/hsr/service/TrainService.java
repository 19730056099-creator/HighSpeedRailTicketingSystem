package com.hsr.service;

import com.hsr.common.ApiException;
import com.hsr.constant.Domains;
import com.hsr.dto.TrainDtos;
import com.hsr.mapper.OccMapper;
import com.hsr.model.OccRow;
import com.hsr.model.TrainAgg;
import com.hsr.rules.Rules;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 查票 / 车次详情 / 席别可售 / 座位图（公开接口，只读）。
 * 余票与票价全部按所选区间 [a,b) 计算（PRD F2 / F6）。
 */
@Service
public class TrainService {

    private final TrainLoader loader;
    private final OccMapper occMapper;

    public TrainService(TrainLoader loader, OccMapper occMapper) {
        this.loader = loader;
        this.occMapper = occMapper;
    }

    /** GET /api/trains/search?from&to&date → { a, b, date, list } */
    public TrainDtos.SearchResult search(String from, String to, String date) {
        if (date == null || date.isBlank()) {
            throw ApiException.badQuery("请选择乘车日期。");
        }
        int a = Domains.stationIndex(from);
        int b = Domains.stationIndex(to);
        if (a < 0 || b < 0 || a >= b) {
            throw ApiException.badQuery("暂时只支持\"北京→济南→南京→上海\"方向的查询（演示数据）");
        }
        String fromName = Domains.stationName(a);
        String toName = Domains.stationName(b);
        List<TrainDtos.TrainItem> list = new ArrayList<>();
        for (TrainAgg t : loader.loadAll()) {
            if (!"运营中".equals(t.getStatus())) continue;
            // BUG-11：按站名映射该车局部站序，不覆盖查询区间的车次直接跳过（短途车不再打挂查票）
            int la = t.stopIndex(fromName);
            int lb = t.stopIndex(toName);
            if (la < 0 || lb < 0 || la >= lb) continue;
            list.add(buildItem(t, la, lb, date, true));   // 查票必须带真实余票 freeByCls
        }
        return new TrainDtos.SearchResult(a, b, date, list);
    }

    /** GET /api/trains/{no} → 车次完整信息（含经停与票价表） */
    public TrainDtos.TrainItem detail(String no) {
        TrainAgg t = needTrain(no);
        return toItem(t);
    }

    /** GET /api/trains/{no}/availability?date&a&b → { 席别: {price, free} } */
    public Map<String, TrainDtos.ClsAvail> availability(String no, String date, int a, int b) {
        TrainAgg t = needTrain(no);
        checkRange(t, a, b);
        List<OccRow> occs = occMapper.selectByTrainDate(t.getId(), date, null);
        Map<String, List<OccRow>> byCls = groupByCls(occs);
        Map<String, TrainDtos.ClsAvail> out = new LinkedHashMap<>();
        for (String cls : Domains.CLASSES) {
            out.put(cls, new TrainDtos.ClsAvail(
                    Rules.priceOf(segPrices(t, cls), a, b),
                    freeCount(cls, byCls.getOrDefault(cls, List.of()), a, b)));
        }
        return out;
    }

    /** GET /api/trains/{no}/seats?date&cls&a&b → 座位图（含每个座位区间占用明细 tip） */
    public TrainDtos.SeatMapDto seatMap(String no, String date, String cls, int a, int b) {
        TrainAgg t = needTrain(no);
        checkRange(t, a, b);
        checkCls(cls);
        List<OccRow> occs = occMapper.selectByTrainDate(t.getId(), date, cls);
        Map<String, List<OccRow>> bySeat = new LinkedHashMap<>();
        for (String s : Domains.seatList(cls)) {
            bySeat.put(s, new ArrayList<>());
        }
        for (OccRow r : occs) {
            bySeat.computeIfAbsent(r.getSeat(), k -> new ArrayList<>()).add(r);
        }
        List<TrainDtos.SeatCell> cells = new ArrayList<>();
        for (String code : Domains.seatList(cls)) {
            List<OccRow> recs = bySeat.get(code);
            boolean free = Rules.seatFree(recs, a, b);
            String tip;
            if (recs.isEmpty()) {
                tip = "座位 " + code + "：全程可售";
            } else {
                List<String> lines = new ArrayList<>();
                for (OccRow r : recs) {
                    lines.add(t.stopName(r.getA()) + "→" + t.stopName(r.getB())
                            + "：" + Rules.maskName(r.getPaxName()) + "（" + r.getStatus() + "）");
                }
                tip = (free ? "你选的区间可售" : "你选的区间已被占用") + "\n"
                        + String.join("\n", lines);
            }
            cells.add(new TrainDtos.SeatCell(code, free, tip));
        }
        return new TrainDtos.SeatMapDto(Domains.seatCar(cls), Domains.SEAT_ROWS.get(cls), cells, date);
    }

    /* ---------------- 内部 ---------------- */

    TrainDtos.TrainItem buildItem(TrainAgg t, int a, int b, String date, boolean withAvail) {
        List<OccRow> occs = withAvail ? occMapper.selectByTrainDate(t.getId(), date, null) : List.of();
        Map<String, List<OccRow>> byCls = groupByCls(occs);
        Map<String, Double> priceByCls = new LinkedHashMap<>();
        Map<String, Integer> freeByCls = new LinkedHashMap<>();
        for (String cls : Domains.CLASSES) {
            priceByCls.put(cls, Rules.priceOf(segPrices(t, cls), a, b));
            freeByCls.put(cls, withAvail
                    ? freeCount(cls, byCls.getOrDefault(cls, List.of()), a, b) : null);
        }
        return new TrainDtos.TrainItem(t.getNo(), t.getStatus(), stops(t), t.getPrice(),
                priceByCls, freeByCls);
    }

    TrainDtos.TrainItem toItem(TrainAgg t) {
        return new TrainDtos.TrainItem(t.getNo(), t.getStatus(), stops(t), t.getPrice(), null, null);
    }

    static List<TrainDtos.StopDto> stops(TrainAgg t) {
        List<TrainDtos.StopDto> out = new ArrayList<>();
        for (TrainAgg.Stop s : t.getStops()) {
            out.add(new TrainDtos.StopDto(s.name(), s.arr(), s.dep()));
        }
        return out;
    }

    static double[] segPrices(TrainAgg t, String cls) {
        double[] arr = t.getPrice().get(cls);
        if (arr == null) {
            throw ApiException.badTrain("车次 " + t.getNo() + " 缺少 " + cls + " 票价数据。");
        }
        return arr;
    }

    static int freeCount(String cls, List<OccRow> occs, int a, int b) {
        Map<String, List<OccRow>> bySeat = new LinkedHashMap<>();
        for (OccRow r : occs) {
            bySeat.computeIfAbsent(r.getSeat(), k -> new ArrayList<>()).add(r);
        }
        int free = 0;
        for (String s : Domains.seatList(cls)) {
            if (Rules.seatFree(bySeat.getOrDefault(s, List.of()), a, b)) free++;
        }
        return free;
    }

    static Map<String, List<OccRow>> groupByCls(List<OccRow> occs) {
        Map<String, List<OccRow>> byCls = new LinkedHashMap<>();
        for (OccRow r : occs) {
            byCls.computeIfAbsent(r.getCls(), k -> new ArrayList<>()).add(r);
        }
        return byCls;
    }

    TrainAgg needTrain(String no) {
        TrainAgg t = no == null ? null : loader.loadByNo(no.trim().toUpperCase());
        if (t == null) {
            throw ApiException.notFound("车次不存在：" + no);
        }
        return t;
    }

    static void checkRange(TrainAgg t, int a, int b) {
        if (a < 0 || b > t.getStops().size() || a >= b) {
            throw ApiException.badQuery("区间不合法：请选择该车的两个经停站且出发在前。");
        }
    }

    static void checkCls(String cls) {
        if (cls == null || !Domains.CLASSES.contains(cls)) {
            throw ApiException.badQuery(cls == null ? "请选择席别。" : "席别不合法：" + cls);
        }
    }
}
