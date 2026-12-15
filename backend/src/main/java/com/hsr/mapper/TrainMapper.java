package com.hsr.mapper;

import com.hsr.model.TrainAgg;
import org.apache.ibatis.annotations.Param;

import java.util.List;
import java.util.Map;

public interface TrainMapper {

    List<TrainAgg> selectAll();

    TrainAgg selectByNo(@Param("no") String no);

    TrainAgg selectById(@Param("id") Long id);

    List<TrainAgg.Stop> selectStops(@Param("trainId") Long trainId);

    List<Map<String, Object>> selectPrices(@Param("trainId") Long trainId);

    /**
     * ⭐ 车次行锁：把"这趟车的售票窗口"关起来（两级锁的第一级）。
     * 下单 / 改签 / 退票 / 取消 / 候补兑现，凡是要动 seat_occupancy 的事务，
     * 都先锁相关车次行（多趟车按 id 升序锁，避免死锁），保证区间校验+插入串行化。
     */
    Long lockById(@Param("id") Long id);

    void insertTrain(@Param("no") String no, @Param("status") String status);

    void insertStop(@Param("trainId") Long trainId, @Param("seq") int seq,
                    @Param("name") String name, @Param("arr") String arr, @Param("dep") String dep);

    void insertPrice(@Param("trainId") Long trainId, @Param("cls") String cls,
                     @Param("seg") int seg, @Param("price") double price);

    void updateStatus(@Param("no") String no, @Param("status") String status);

    void deleteStops(@Param("trainId") Long trainId);

    void deletePrices(@Param("trainId") Long trainId);
}
