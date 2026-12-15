package com.hsr.mapper;

import com.hsr.model.OrderPaxRow;
import com.hsr.model.OrderRow;
import org.apache.ibatis.annotations.Param;

import java.util.List;

public interface OrderMapper {

    void insert(OrderRow order);

    /** 行锁读取订单（支付/取消/退票/改签都必须先锁订单行，防并发重复操作） */
    OrderRow lockByCode(@Param("code") String code);

    OrderRow findByCode(@Param("code") String code);

    List<OrderRow> findMine(@Param("userId") Long userId,
                            @Param("status") String status,
                            @Param("from") String from,
                            @Param("to") String to);

    List<OrderRow> findAdmin(@Param("q") String q,
                             @Param("status") String status,
                             @Param("dayStart") Long dayStart,
                             @Param("dayEnd") Long dayEnd);

    List<OrderPaxRow> findPaxes(@Param("orderId") Long orderId);

    void insertPax(@Param("p") OrderPaxRow pax);

    void updatePaxSeat(@Param("id") Long id, @Param("seat") String seat);

    /** 状态流转（pay/cancel/refund/rebook/timeout 各自指定目标状态） */
    void updateStatus(@Param("id") Long id, @Param("status") String status);

    void updatePay(@Param("id") Long id, @Param("paidAt") Long paidAt, @Param("status") String status);

    void updateRefund(@Param("id") Long id, @Param("status") String status,
                      @Param("refundFee") Double refundFee, @Param("refundBack") Double refundBack,
                      @Param("refundTierLabel") String refundTierLabel);

    void updateRebook(@Param("id") Long id, @Param("trainId") Long trainId,
                      @Param("trainNo") String trainNo, @Param("a") int a, @Param("b") int b,
                      @Param("amount") double amount,
                      @Param("departAt") Long departAt, @Param("travelDate") String travelDate,
                      @Param("rebookFromTrain") String rebookFromTrain,
                      @Param("rebookDiff") Double rebookDiff, @Param("rebookAt") Long rebookAt,
                      @Param("status") String status);

  void updateCode(@Param("id") Long id, @Param("code") String code);

    int countAll();

    /** sweep：扫出已过期待支付订单 */
    List<OrderRow> findExpiredPending(@Param("now") long now);

    /** sweep：已支付且开车超过 1 小时的订单转已乘车 */
    List<OrderRow> findRideDue(@Param("now") long now);
}
