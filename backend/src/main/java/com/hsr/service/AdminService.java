package com.hsr.service;

import com.hsr.common.ApiException;
import com.hsr.constant.Domains;
import com.hsr.dto.AdminDtos;
import com.hsr.dto.OrderDtos;
import com.hsr.dto.TrainDtos;
import com.hsr.mapper.OccMapper;
import com.hsr.mapper.OrderMapper;
import com.hsr.mapper.TrainMapper;
import com.hsr.model.OccRow;
import com.hsr.model.OrderRow;
import com.hsr.model.TrainAgg;
import com.hsr.rules.Rules;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;

/**
 * 管理端：车次管理（新增/编辑/停运/恢复）、订单查询（只读）、座位区间占用表（答辩核心证据）。
 */
@Service
public class AdminService {

    private static final Pattern HM = Pattern.compile("^([01]\\d|2[0-3]):[0-5]\\d$");

    private final TrainMapper trainMapper;
    private final TrainLoader loader;
    private final OccMapper occMapper;
    private final OrderMapper orderMapper;
    private final OrderAssembler assembler;

    public AdminService(TrainMapper trainMapper, TrainLoader loader, OccMapper occMapper,
                        OrderMapper orderMapper, OrderAssembler assembler) {
        this.trainMapper = trainMapper;
        this.loader = loader;
        this.occMapper = occMapper;
        this.orderMapper = orderMapper;
        this.assembler = assembler;
    }

    /* ============ 车次管理 ============ */

    public List<TrainDtos.TrainItem> trains() {
        List<TrainDtos.TrainItem> out = new ArrayList<>();
        for (TrainAgg t : loader.loadAll()) {
            out.add(new TrainDtos.TrainItem(t.getNo(), t.getStatus(),
                    TrainService.stops(t), t.getPrice(), null, null));
        }
        return out;
    }

    @Transactional
    public TrainDtos.TrainItem saveTrain(AdminDtos.SaveTrainReq req, boolean isNew) {
        String no = req.no() == null ? "" : req.no().trim().toUpperCase();
        List<TrainDtos.StopDto> stops = req.stops() == null ? List.of() : req.stops();
        if (no.isEmpty()) {
            throw ApiException.badTrain("请填写车次号。");
        }
        if (no.length() > 8) {
            throw ApiException.badTrain("车次号最长 8 个字符。");   // BUG-14：train.no VARCHAR(8)，超长应 400 而非落库 500
        }
        if (stops.size() < 2) {
            throw ApiException.badTrain("至少需要 2 个经停站。");
        }
        // BUG-14：站名限演示站表、不重复、按线路方向排列
        int prevIdx = -1;
        for (TrainDtos.StopDto s : stops) {
            if (s.name() == null || s.name().trim().isEmpty()) {
                throw ApiException.badTrain("站名不能为空。");
            }
            String name = s.name().trim();
            if (!Domains.STATIONS.contains(name)) {
                throw ApiException.badTrain("站名只能是演示线路车站：北京 / 济南 / 南京 / 上海。");
            }
            int idx = Domains.stationIndex(name);
            if (idx == prevIdx) {
                throw ApiException.badTrain("经停站不能重复：" + name + "。");
            }
            if (idx < prevIdx) {
                throw ApiException.badTrain("经停站须按线路方向排列：北京 → 济南 → 南京 → 上海。");
            }
            prevIdx = idx;
        }
        for (int i = 0; i < stops.size(); i++) {
            TrainDtos.StopDto s = stops.get(i);
            if (i > 0 && (s.arr() == null || !HM.matcher(s.arr()).matches())) {
                throw ApiException.badTrain("第 " + i + " 站到达时刻格式应为 HH:mm。");
            }
            if (i < stops.size() - 1 && (s.dep() == null || !HM.matcher(s.dep()).matches())) {
                throw ApiException.badTrain("第 " + i + " 站出发时刻格式应为 HH:mm。");
            }
        }
        if (req.price() == null) {
            throw ApiException.badTrain("请填写各席别票价。");
        }
        for (String cls : Domains.CLASSES) {
            double[] arr = req.price().get(cls);
            if (arr == null || arr.length != stops.size() - 1) {
                throw ApiException.badTrain(cls + " 票价应为 " + (stops.size() - 1) + " 段非负数字。");
            }
            for (double v : arr) {
                if (!(v >= 0)) {
                    throw ApiException.badTrain(cls + " 票价应为 " + (stops.size() - 1) + " 段非负数字。");
                }
            }
        }

        TrainAgg exist = loader.loadByNo(no);
        // BUG-13：新增（POST）遇已存在车次号 → 400，绝不静默覆盖；只有编辑（PUT）走全删重插
        if (isNew && exist != null) {
            throw ApiException.badTrain("车次号已存在，请改用编辑。");
        }
        if (!isNew && exist == null) {
            throw ApiException.notFound("车次不存在：" + no);
        }
        if (exist != null) {
            // 编辑：全删重插经停与票价（演示车次无历史订单冲突时安全）
            trainMapper.deleteStops(exist.getId());
            trainMapper.deletePrices(exist.getId());
            insertStopsAndPrices(exist.getId(), stops, req.price());
            TrainAgg fresh = loader.loadByNo(no);
            return new TrainDtos.TrainItem(fresh.getNo(), fresh.getStatus(),
                    TrainService.stops(fresh), fresh.getPrice(), null, null);
        }
        trainMapper.insertTrain(no, "运营中");
        TrainAgg t = loader.loadByNo(no);
        insertStopsAndPrices(t.getId(), stops, req.price());
        TrainAgg fresh = loader.loadByNo(no);
        return new TrainDtos.TrainItem(fresh.getNo(), fresh.getStatus(),
                TrainService.stops(fresh), fresh.getPrice(), null, null);
    }

    private void insertStopsAndPrices(Long trainId, List<TrainDtos.StopDto> stops,
                                      java.util.Map<String, double[]> price) {
        for (int i = 0; i < stops.size(); i++) {
            TrainDtos.StopDto s = stops.get(i);
            trainMapper.insertStop(trainId, i, s.name().trim(), s.arr(), s.dep());
        }
        for (String cls : Domains.CLASSES) {
            double[] arr = price.get(cls);
            for (int seg = 0; seg < arr.length; seg++) {
                trainMapper.insertPrice(trainId, cls, seg, arr[seg]);
            }
        }
    }

    @Transactional
    public TrainDtos.TrainItem setTrainStatus(String no, String status) {
        TrainAgg t = no == null ? null : loader.loadByNo(no.trim().toUpperCase());
        if (t == null) {
            throw ApiException.notFound("车次不存在：" + no);
        }
        if (!"运营中".equals(status) && !"已停运".equals(status)) {
            throw ApiException.badTrain("车次状态只支持 运营中 / 已停运。");
        }
        trainMapper.updateStatus(t.getNo(), status);
        TrainAgg fresh = loader.loadByNo(t.getNo());
        return new TrainDtos.TrainItem(fresh.getNo(), fresh.getStatus(),
                TrainService.stops(fresh), fresh.getPrice(), null, null);
    }

    /* ============ 订单管理（只读） ============ */

    public List<OrderDtos.OrderDto> orders(String q, String status, String date) {
        Long dayStart = null;
        Long dayEnd = null;
        if (date != null && !date.isBlank()) {
            dayStart = TrainLoader.dayStart(date);
            dayEnd = dayStart + 86400_000L;
        }
        List<OrderRow> rows = orderMapper.findAdmin(q, status, dayStart, dayEnd);
        List<OrderDtos.OrderDto> out = new ArrayList<>();
        for (OrderRow o : rows) {
            out.add(assembler.toDto(o, loader.loadById(o.getTrainId()), false));
        }
        return out;
    }

    /* ============ 座位区间占用表（答辩核心证据） ============ */

    /**
     * GET /api/admin/seat-occupancy?trainNo&date&cls
     * 每座位一行，单元格三种：
     *   none —— 该段无人占用（显示 —）
     *   rec  —— 记录起始段：{ rec, span, dead, fromName, toName }
     *   cont —— 跨段记录的后续段：{ from, dead }（显示"↳ 同上"）
     * 同一区段既有已释放记录又有新订单时优先展示生效记录。
     */
    public AdminDtos.SeatOccResult seatOcc(String trainNo, String date, String cls) {
        TrainAgg t = trainNo == null ? null : loader.loadByNo(trainNo.trim().toUpperCase());
        if (t == null) {
            throw ApiException.notFound("车次不存在：" + trainNo);
        }
        TrainService.checkCls(cls);

        List<AdminDtos.Seg> segs = new ArrayList<>();
        for (int i = 0; i < t.getStops().size() - 1; i++) {
            segs.add(new AdminDtos.Seg(i, t.stopName(i), t.stopName(i + 1)));
        }
        int segCount = segs.size();

        List<OccRow> occs = occMapper.selectByTrainDate(t.getId(), date, cls);
        java.util.Map<String, List<OccRow>> bySeat = new java.util.LinkedHashMap<>();
        for (String s : Domains.seatList(cls)) {
            bySeat.put(s, new ArrayList<>());
        }
        for (OccRow r : occs) {
            bySeat.computeIfAbsent(r.getSeat(), k -> new ArrayList<>()).add(r);
        }

        List<AdminDtos.OccRowDto> rows = new ArrayList<>();
        for (String seat : Domains.seatList(cls)) {
            List<OccRow> rs = bySeat.get(seat);
            List<Object> cells = new ArrayList<>(segCount);
            for (int i = 0; i < segCount; i++) {
                int seg = i;
                // 覆盖该段的记录：s <= seg 且 e >= seg+1
                List<OccRow> covering = rs.stream()
                        .filter(x -> x.getA() <= seg && x.getB() >= seg + 1)
                        .toList();
                if (covering.isEmpty()) {
                    cells.add(new AdminDtos.NoneCell());
                    continue;
                }
                // 优先生效记录
                OccRow r = covering.stream().filter(x -> Rules.isActiveStatus(x.getStatus()))
                        .findFirst().orElse(covering.get(0));
                if (r.getA() != seg) {
                    cells.add(new AdminDtos.ContCell(t.stopName(r.getA()),
                            !Rules.isActiveStatus(r.getStatus())));
                } else {
                    cells.add(new AdminDtos.RecCell(
                            toRecDto(r, t), r.getB() - r.getA(),
                            !Rules.isActiveStatus(r.getStatus()),
                            t.stopName(r.getA()), t.stopName(r.getB())));
                }
            }
            int used = (int) rs.stream().filter(x -> Rules.isActiveStatus(x.getStatus())).count();
            rows.add(new AdminDtos.OccRowDto(seat, Domains.seatCar(cls), cells, used));
        }
        return new AdminDtos.SeatOccResult(segs, rows);
    }

    private AdminDtos.OccRecDto toRecDto(OccRow r, TrainAgg t) {
        String code = r.getOrderCode() == null ? String.valueOf(r.getOrderId()) : r.getOrderCode();
        return new AdminDtos.OccRecDto(
                r.getA(), r.getB(),
                Rules.maskName(r.getPaxName()),
                code.length() > 4 ? code.substring(code.length() - 4) : code,
                code,
                r.getStatus());
    }
}
