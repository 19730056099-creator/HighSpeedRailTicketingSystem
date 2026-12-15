package com.hsr.mapper;

import com.hsr.model.WlRow;
import org.apache.ibatis.annotations.Param;

import java.util.List;

public interface WlMapper {

    /** 全部候补（看板统计用） */
    List<WlRow> findAll();

    void insert(WlRow wl);

    List<WlRow> findByUser(@Param("userId") Long userId);

    WlRow findById(@Param("id") Long id);

    WlRow findByCode(@Param("code") String code);

    /** 回填正式候补号（先插临时号拿 id，再回填 HBxx，同一事务内） */
    void updateCodeById(@Param("id") Long id, @Param("code") String code);

    /** 全部“排队中”（计算排队位次用） */
    List<WlRow> findQueuedAll();

    /**
     * 兑现匹配候选：同席别同日期同区间、排队中、未过截止，按登记顺序，行锁防重复兑现。
     */
    List<WlRow> lockQueuedForMatch(@Param("cls") String cls,
                                   @Param("travelDate") String travelDate,
                                   @Param("fromName") String fromName,
                                   @Param("toName") String toName,
                                   @Param("now") long now);

    void updateStatus(@Param("id") Long id, @Param("status") String status);

    void markFulfilled(@Param("id") Long id, @Param("status") String status,
                       @Param("fulfilledOrderId") Long fulfilledOrderId);

    /** sweep：把过期的排队候补批量作废 */
    int expireDue(@Param("now") long now);
}
