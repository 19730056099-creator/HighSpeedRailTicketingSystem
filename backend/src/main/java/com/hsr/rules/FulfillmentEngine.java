package com.hsr.rules;

import java.util.ArrayList;
import java.util.List;

/**
 * 候补匹配引擎（纯函数，可单元测试 —— PRD A5）。
 *
 * 语义（PRD F7 / frontend-api-needs 1.5-5）：
 * 某区间被释放后，把"同车次、同日期、同区间、同席别"且排队中的候补按登记顺序逐个尝试，
 * 队首匹配不上（该区间仍无空座）就跳过，继续看下一条——不同候补的区间可能不同。
 * 匹配上 = 为其选定一个使候补区间全程空闲的座位。
 *
 * 本类只做"决定"，不做落库：调用方（WaitlistService）负责在事务里加锁后调用。
 */
public final class FulfillmentEngine {

    private FulfillmentEngine() {}

    /** 座位 → 该座位上的占用记录列表 */
    public interface SeatOccs {
        String seat();
        List<? extends Rules.Occ> occs();
    }

    /** 排队中的候补（按登记顺序传入） */
    public interface Queued {
        String code();
        int a();
        int b();
    }

    /** 一次匹配结果：这条候补用哪个座位兑现 */
    public record Match(String wlCode, int a, int b, String seat) {}

    /**
     * 给定座位占用全量数据与按序候补队列，返回"最多能兑现哪些候补"。
     * 每兑现一条，新订单的占用立即参与后续判断（座位被用掉就不能再给下一条）。
     */
    public static List<Match> match(List<? extends SeatOccs> seatOccs, List<? extends Queued> queued) {
        List<Match> out = new ArrayList<>();
        if (seatOccs == null || seatOccs.isEmpty() || queued == null || queued.isEmpty()) {
            return out;
        }
        // 工作副本：每座位一份占用列表（兑现后要把新区间记进去）
        List<Work> works = new ArrayList<>(seatOccs.size());
        for (SeatOccs s : seatOccs) {
            works.add(new Work(s.seat(), new ArrayList<>(s.occs() == null ? List.of() : s.occs())));
        }
        for (Queued w : queued) {
            String found = null;
            for (Work wk : works) {
                if (Rules.seatFree(wk.occs, w.a(), w.b())) {
                    found = wk.seat;
                    break;
                }
            }
            if (found == null) continue; // 该候补区间仍无空座：跳过，看下一条
            final String hit = found;
            Work wk = works.stream().filter(x -> x.seat.equals(hit)).findFirst().orElseThrow();
            // 新订单"待支付"也占座（与下单口径一致），防止同批兑现撞车
            wk.occs.add(new Rec(w.a(), w.b(), "待支付"));
            out.add(new Match(w.code(), w.a(), w.b(), hit));
        }
        return out;
    }

    private record Rec(int a, int b, String status) implements Rules.Occ {}

    private static final class Work {
        final String seat;
        final List<Rules.Occ> occs;
        Work(String seat, List<Rules.Occ> occs) { this.seat = seat; this.occs = occs; }
    }
}
