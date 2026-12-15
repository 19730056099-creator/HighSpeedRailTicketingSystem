package com.hsr.service;

import com.hsr.common.ApiException;
import com.hsr.constant.Domains;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

/**
 * null 入参防雷单测（BUG-18 回归）。
 * v6 实测三条 500：候补不带 from/to、下单 cls=null、候补 cls=null——
 * 根因是 List.of 集合对 indexOf(null)/contains(null) 直接抛 NPE。
 * 修复点：Domains.stationIndex 兜 null 返回 -1；TrainService.checkCls 兜 null 返 400。
 */
class NullGuardTest {

    @Test
    @DisplayName("stationIndex(null) 返回 -1 而不是抛 NPE（BUG-18：候补 from/to 缺失）")
    void stationIndexNull() {
        assertEquals(-1, Domains.stationIndex(null));
    }

    @Test
    @DisplayName("checkCls(null) 抛 BAD_QUERY 400（BUG-18：下单/候补 cls=null）")
    void checkClsNull() {
        ApiException e = assertThrows(ApiException.class, () -> TrainService.checkCls(null));
        assertEquals(400, e.getHttpStatus());
        assertEquals("BAD_QUERY", e.getCode());
        assertEquals("请选择席别。", e.getMessage());
    }

    @Test
    @DisplayName("checkCls 非空非法值照旧 400（不因修复放宽）")
    void checkClsInvalidStillRejected() {
        ApiException e = assertThrows(ApiException.class, () -> TrainService.checkCls("硬座"));
        assertEquals(400, e.getHttpStatus());
        assertEquals("席别不合法：硬座", e.getMessage());
    }
}
