package com.hsr.rules;

import java.util.List;

/**
 * 纯业务规则（无任何框架/数据库依赖，可独立单元测试 —— PRD A5）。
 * 语义与 design/PRD.md §6.1 F4（退票分档）、§6.2（分段复用）逐条对应，
 * 并与前端 frontend/src/rules.js 保持同一口径。
 *
 * 这是答辩最核心的一页代码：票价 / 分档 / 区间冲突 全部在这里。
 */
public final class Rules {

    private Rules() {}

    /** 金额保留两位小数（分位四舍五入） */
    public static double round2(double n) {
        return Math.round(n * 100.0) / 100.0;
    }

    /**
     * 区间冲突判定（PRD §6.2 规则 3）：
     * 两个区间 [s1,e1) 与 [s2,e2) 左闭右开，
     * 冲突 ⇔ newStart < oldEnd && newEnd > oldStart。
     * 首尾刚好接上（如 [0,1) 与 [1,2)）不算冲突，可以续卖。
     */
    public static boolean intervalConflict(int s1, int e1, int s2, int e2) {
        return s1 < e2 && e1 > s2;
    }

    /**
     * 占用记录是否"生效"（还占着这个座位）。
     * 只有 待支付/已支付/已乘车 三种状态占座；
     * 已退票 / 已取消 / 已改签 都视为释放（PRD §6.2 规则 4）。
     */
    public static boolean isActiveStatus(String status) {
        return "待支付".equals(status) || "已支付".equals(status) || "已乘车".equals(status);
    }

    /**
     * 票价按实际乘坐区间累加（PRD F2 / frontend-api-needs 1.5-2）：
     * seg 为"每相邻两站的区段单价"数组（长度 = 站数-1），
     * [a,b) 的票价 = price[a] + price[a+1] + ... + price[b-1]。
     */
    public static double priceOf(double[] seg, int a, int b) {
        double s = 0;
        for (int i = a; i < b; i++) {
            s += seg[i];
        }
        return round2(s);
    }

    /**
     * 退票手续费分档（PRD §6.1 F4，以开车时间为准）：
     * 距开车 ≥ 8 天     → 0%
     * 距开车 ≥ 48 小时  → 5%
     * 距开车 ≥ 24 小时  → 10%
     * 距开车 < 24 小时  → 20%
     * label 是命中档位原文，退票时随手续费一起落库，避免随时间漂移。
     */
    public static RefundTier refundTier(long departAtMs, long nowMs) {
        double hours = (departAtMs - nowMs) / 3600000.0;
        if (hours >= 24 * 8) {
            return new RefundTier(0.0, "距开车 8 天以上，免手续费");
        }
        if (hours >= 48) {
            return new RefundTier(0.05, "距开车 48 小时以上，手续费 5%");
        }
        if (hours >= 24) {
            return new RefundTier(0.10, "距开车 24 小时以上，手续费 10%");
        }
        return new RefundTier(0.20, "距开车不足 24 小时，手续费 20%");
    }

    /** 退票档位：费率 + 档位原文 */
    public record RefundTier(double rate, String label) {}

    /** 一条占用记录的最小语义（供冲突判定/候补匹配复用） */
    public interface Occ {
        int a();
        int b();
        String status();
    }

    /**
     * 座位在 [a,b) 是否可售：存在任一生效记录与该区间冲突即不可售。
     */
    public static boolean seatFree(List<? extends Occ> recs, int a, int b) {
        if (recs == null) return true;
        for (Occ r : recs) {
            if (isActiveStatus(r.status()) && intervalConflict(r.a(), r.b(), a, b)) {
                return false;
            }
        }
        return true;
    }

    /**
     * 脱敏：证件号 前4 + 10个* + 后4（如 3301**********1234）。
     * 长度不足 8 位时原样返回（空值安全）。
     */
    public static String maskId(String id) {
        if (id == null || id.length() < 8) return id == null ? "" : id;
        return id.substring(0, 4) + "**********" + id.substring(id.length() - 4);
    }

    /** 脱敏：手机号 前3 + **** + 后4 */
    public static String maskPhone(String p) {
        if (p == null || p.length() < 11) return p == null ? "" : p;
        return p.substring(0, 3) + "****" + p.substring(7);
    }

    /** 脱敏：姓名 姓 + *（如 张*） */
    public static String maskName(String n) {
        if (n == null || n.isEmpty()) return "";
        return n.charAt(0) + "*";
    }
}
