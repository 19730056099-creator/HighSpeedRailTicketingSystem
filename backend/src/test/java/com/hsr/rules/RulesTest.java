package com.hsr.rules;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

/**
 * 纯业务规则单元测试（PRD A5）：
 * 票价区间累加 / 退票手续费分档 / 区间冲突判定（含 PRD §6.2 示例用例）/ 金额与脱敏。
 */
class RulesTest {

    private static final long H = 3600_000L;

    @Nested
    @DisplayName("票价按区间累加（G1 二等座 [184.5, 259.0, 219.0]）")
    class PriceTest {

        double[] g1Second = {184.5, 259.0, 219.0};

        @Test
        @DisplayName("北京→济南 [0,1) = 184.5")
        void seg01() {
            assertEquals(184.5, Rules.priceOf(g1Second, 0, 1));
        }

        @Test
        @DisplayName("北京→南京 [0,2) = 184.5+259.0 = 443.5")
        void seg02() {
            assertEquals(443.5, Rules.priceOf(g1Second, 0, 2));
        }

        @Test
        @DisplayName("济南→上海 [1,3) = 259.0+219.0 = 478.0")
        void seg13() {
            assertEquals(478.0, Rules.priceOf(g1Second, 1, 3));
        }

        @Test
        @DisplayName("全程 [0,3) = 662.5")
        void seg03() {
            assertEquals(662.5, Rules.priceOf(g1Second, 0, 3));
        }

        @Test
        @DisplayName("同区间同价：[1,2) 与单段价格一致")
        void single() {
            assertEquals(259.0, Rules.priceOf(g1Second, 1, 2));
        }
    }

    @Nested
    @DisplayName("退票手续费分档（以开车时间为准）")
    class RefundTierTest {

        long now = 1_700_000_000_000L;

        @Test
        @DisplayName("距开车 ≥ 8 天：0%")
        void tier8d() {
            Rules.RefundTier t = Rules.refundTier(now + 8 * 24 * H, now);
            assertEquals(0.0, t.rate());
            assertTrue(t.label().contains("8 天"));
        }

        @Test
        @DisplayName("距开车恰好 8 天边界：0%（≥ 含等于）")
        void tier8dEdge() {
            assertEquals(0.0, Rules.refundTier(now + 8 * 24 * H, now).rate());
        }

        @Test
        @DisplayName("距开车 7 天 23 小时：5%")
        void tier48h() {
            Rules.RefundTier t = Rules.refundTier(now + (8 * 24 - 1) * H, now);
            assertEquals(0.05, t.rate());
        }

        @Test
        @DisplayName("距开车恰好 48 小时：5%")
        void tier48hEdge() {
            assertEquals(0.05, Rules.refundTier(now + 48 * H, now).rate());
        }

        @Test
        @DisplayName("距开车 47.9 小时：10%")
        void tier24h() {
            assertEquals(0.10, Rules.refundTier(now + (long) (47.9 * H), now).rate());
        }

        @Test
        @DisplayName("距开车恰好 24 小时：10%")
        void tier24hEdge() {
            assertEquals(0.10, Rules.refundTier(now + 24 * H, now).rate());
        }

        @Test
        @DisplayName("距开车不足 24 小时：20%")
        void tierUnder24h() {
            Rules.RefundTier t = Rules.refundTier(now + 23 * H, now);
            assertEquals(0.20, t.rate());
            assertTrue(t.label().contains("24 小时"));
        }

        @Test
        @DisplayName("已发车（负时长）：20%")
        void tierDeparted() {
            assertEquals(0.20, Rules.refundTier(now - H, now).rate());
        }
    }

    @Nested
    @DisplayName("区间冲突判定（PRD §6.2 示例用例，经停 北京0/济南1/南京2/上海3，座位 3车05A）")
    class ConflictTest {

        @Test
        @DisplayName("张三 [0,1) 已售 → 李四 [1,2) 首尾相接可卖")
        void backToBack() {
            assertFalse(Rules.intervalConflict(1, 2, 0, 1));
        }

        @Test
        @DisplayName("张三 [0,1) + 李四 [1,2) 已售 → 王五 [2,3) 仍可卖")
        void threeSegments() {
            assertFalse(Rules.intervalConflict(2, 3, 0, 1));
            assertFalse(Rules.intervalConflict(2, 3, 1, 2));
        }

        @Test
        @DisplayName("张三 [0,1) 已售 → 赵六 [0,2) 拒绝（与张三重叠）")
        void overlapStart() {
            assertTrue(Rules.intervalConflict(0, 2, 0, 1));
        }

        @Test
        @DisplayName("李四 [1,2) 已售 → 赵六 [0,2) 拒绝（与李四重叠）")
        void overlapEnd() {
            assertTrue(Rules.intervalConflict(0, 2, 1, 2));
        }

        @Test
        @DisplayName("李四 [1,2) + 王五 [2,3) 已售 → 刘七 [1,3) 拒绝（两段都重叠）")
        void overlapBoth() {
            assertTrue(Rules.intervalConflict(1, 3, 1, 2));
            assertTrue(Rules.intervalConflict(1, 3, 2, 3));
        }

        @Test
        @DisplayName("被新单完全包含的旧单也算冲突：新 [0,3) vs 旧 [1,2)")
        void contains() {
            assertTrue(Rules.intervalConflict(0, 3, 1, 2));
        }

        @Test
        @DisplayName("首尾刚好接上不算冲突（左闭右开语义）")
        void edgeTouch() {
            assertFalse(Rules.intervalConflict(3, 5, 5, 8));
            assertFalse(Rules.intervalConflict(5, 8, 3, 5));
        }
    }

    @Nested
    @DisplayName("占用状态与脱敏")
    class MiscTest {

        @Test
        @DisplayName("占座状态：待支付/已支付/已乘车生效，已退票/已取消/已改签释放")
        void activeStatus() {
            assertTrue(Rules.isActiveStatus("待支付"));
            assertTrue(Rules.isActiveStatus("已支付"));
            assertTrue(Rules.isActiveStatus("已乘车"));
            assertFalse(Rules.isActiveStatus("已退票"));
            assertFalse(Rules.isActiveStatus("已取消"));
            assertFalse(Rules.isActiveStatus("已改签"));
        }

        @Test
        @DisplayName("证件号脱敏：前 4 + 10 星 + 后 4")
        void maskId() {
            assertEquals("3301**********1234", Rules.maskId("330102199805121234"));
        }

        @Test
        @DisplayName("手机号脱敏：前 3 + 4 星 + 后 4")
        void maskPhone() {
            assertEquals("138****8000", Rules.maskPhone("13800138000"));
        }

        @Test
        @DisplayName("姓名脱敏：姓 + 星")
        void maskName() {
            assertEquals("张*", Rules.maskName("张晓"));
        }

        @Test
        @DisplayName("round2 分位四舍五入")
        void round() {
            assertEquals(1072.00, Rules.round2(1071.999));
            assertEquals(184.55, Rules.round2(184.549));
        }
    }
}
