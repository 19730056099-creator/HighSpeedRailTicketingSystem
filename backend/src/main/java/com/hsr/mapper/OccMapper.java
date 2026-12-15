package com.hsr.mapper;

import com.hsr.model.OccRow;
import org.apache.ibatis.annotations.Param;

import java.util.List;

public interface OccMapper {

    /**
     * ⭐ 区间占用的"显示 + 预锁定"读取（FOR UPDATE）：
     * 返回这些座位在该车次该日期该席别下的全部占用记录（含已退/已取消，供 tip 明细展示）。
     * 写入互斥的最终保证是 train 行锁（见 TrainMapper.lockById）；此处 FOR UPDATE
     * 同时锁定已有占用行，用于返回"是谁抢走了"的明细。
     */
    List<OccRow> selectForUpdate(@Param("trainId") Long trainId,
                                 @Param("travelDate") String travelDate,
                                 @Param("cls") String cls,
                                 @Param("seats") List<String> seats);

    /** 座位图 / 余票 / 占用表：某车次某日期（可限定席别）全部占用，含乘车人姓名 */
    List<OccRow> selectByTrainDate(@Param("trainId") Long trainId,
                                   @Param("travelDate") String travelDate,
                                   @Param("cls") String cls);

    void insert(OccRow occ);

    /**
     * 订单状态变化同步占用状态（status 与订单同步；'已退票'/'已取消'/'已改签' 都视为释放）。
     * 改签时必须传 trainId，只改原车次的记录。
     */
    int updateStatusByOrder(@Param("orderId") Long orderId,
                            @Param("from") String from,
                            @Param("to") String to,
                            @Param("trainId") Long trainId);
}
