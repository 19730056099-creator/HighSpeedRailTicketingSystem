package com.hsr.mapper;

import com.hsr.model.OpRow;
import org.apache.ibatis.annotations.Param;

import java.util.List;

public interface OpMapper {

    void insert(OpRow op);

    /** 订单操作记录（详情页 ops），按时间排序 */
    List<OpRow> findByOrder(@Param("orderId") Long orderId);
}
