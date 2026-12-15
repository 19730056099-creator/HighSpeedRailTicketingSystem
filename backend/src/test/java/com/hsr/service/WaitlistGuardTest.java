package com.hsr.service;

import com.hsr.common.ApiException;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * 候补入参校验与编号规则单测（OBS-06 + BUG-22，补在 v8 之后：此前单测停在 42 条没覆盖这两处）。
 * OBS-06：submit 的站名三段提示拆出 checkStations 后可直接断言（v8 W1 的 23 条接口实测对应这里）。
 * BUG-22：正式号 HB+%04d(id)，与种子/旧库两位号段（HB21/HB22）形状不同 → uk_code 永不冲突。
 */
class WaitlistGuardTest {

    @Nested
    @DisplayName("OBS-06：站名校验三段文案")
    class StationMsgTest {

        @Test
        @DisplayName("null / 空串 / 全空格 / 只填一边 → 请填写出发站和到达站。")
        void blankStations() {
            String[][] cases = {
                    {null, null}, {"", ""}, {"  ", "  "}, {"  ", "北京"}, {"北京", null}, {"北京", ""}
            };
            for (String[] c : cases) {
                ApiException e = assertThrows(ApiException.class, () -> WaitlistService.checkStations(c[0], c[1]),
                        "应拒绝: from=" + c[0] + ", to=" + c[1]);
                assertEquals(400, e.getHttpStatus());
                assertEquals("BAD_QUERY", e.getCode());
                assertEquals("请填写出发站和到达站。", e.getMessage());
            }
        }

        @Test
        @DisplayName("站名不在演示线路（火星站/广州南） → 暂时只支持…（演示数据）")
        void unknownStation() {
            for (String to : new String[]{"上海", "广州南"}) {
                ApiException e = assertThrows(ApiException.class, () -> WaitlistService.checkStations("火星站", to));
                assertEquals(400, e.getHttpStatus());
                assertEquals("暂时只支持\"北京→济南→南京→上海\"方向的候补（演示数据）", e.getMessage());
            }
        }

        @Test
        @DisplayName("顺序反 / 同站 → 出发站必须在到达站之前")
        void reversedOrSame() {
            String[][] cases = {{"上海", "北京"}, {"南京", "南京"}};
            for (String[] c : cases) {
                ApiException e = assertThrows(ApiException.class, () -> WaitlistService.checkStations(c[0], c[1]));
                assertEquals(400, e.getHttpStatus());
                assertEquals("出发站必须在到达站之前", e.getMessage());
            }
        }

        @Test
        @DisplayName("没填站名优先于顺序问题（校验次序不串台）")
        void blankBeatsOrder() {
            // from=上海 已填、to 没填：不是"顺序反"，是"没填全"
            ApiException e = assertThrows(ApiException.class, () -> WaitlistService.checkStations("上海", "  "));
            assertEquals("请填写出发站和到达站。", e.getMessage());
        }

        @Test
        @DisplayName("合法站名（北京→上海）不抛错")
        void validStationsPass() {
            assertDoesNotThrow(() -> WaitlistService.checkStations("北京", "上海"));
        }
    }

    @Nested
    @DisplayName("BUG-22：候补号 HB + 4 位 id，与旧两位号段永不重叠")
    class WlCodeTest {

        @Test
        @DisplayName("撞库区 id=21/22 → HB0021/HB0022，不等于旧种子号 HB21/HB22")
        void collisionZone() {
            assertEquals("HB0021", WaitlistService.wlCode(21));
            assertEquals("HB0022", WaitlistService.wlCode(22));
            // v8 在空库上必现 500 的就是这两对：新号 6 字符 vs 旧种子号 4 字符，形状都不同
            assertNotEquals("HB21", WaitlistService.wlCode(21));
            assertNotEquals("HB22", WaitlistService.wlCode(22));
        }

        @Test
        @DisplayName("零填充格式：1→HB0001（与种子同规则）、9999→HB9999")
        void format() {
            assertEquals("HB0001", WaitlistService.wlCode(1));
            assertEquals("HB0002", WaitlistService.wlCode(2));
            assertEquals("HB9999", WaitlistService.wlCode(9999));
        }

        @Test
        @DisplayName("长度 ≤ VARCHAR(12)：id 到千万级也放得下")
        void fitsColumn() {
            for (long id : new long[]{1, 23, 9999, 99_999_999L}) {
                String code = WaitlistService.wlCode(id);
                assertTrue(code.length() <= 12, "超长: " + code);
                assertTrue(code.startsWith("HB"));
            }
        }
    }
}
