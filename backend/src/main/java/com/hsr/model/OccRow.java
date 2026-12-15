package com.hsr.model;

import com.hsr.rules.Rules;

/** seat_occupancy 表行（分段复用核心表） */
public class OccRow implements Rules.Occ {
    private Long id;
    private Long trainId;
    private String travelDate;
    private String cls;
    private String seat;
    private int a;
    private int b;
    private Long orderId;
    private String status;
    private Long createdAt;
    private String paxName;   // 表列 pax_name：姓名快照（下单/改签写入）；历史空值由 join order_passenger 兜底
    private String orderCode; // 非表列：join orders 得到的对外订单号

    @Override public int a() { return a; }
    @Override public int b() { return b; }
    @Override public String status() { return status; }

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }
    public Long getTrainId() { return trainId; }
    public void setTrainId(Long trainId) { this.trainId = trainId; }
    public String getTravelDate() { return travelDate; }
    public void setTravelDate(String travelDate) { this.travelDate = travelDate; }
    public String getCls() { return cls; }
    public void setCls(String cls) { this.cls = cls; }
    public String getSeat() { return seat; }
    public void setSeat(String seat) { this.seat = seat; }
    public int getA() { return a; }
    public void setA(int a) { this.a = a; }
    public int getB() { return b; }
    public void setB(int b) { this.b = b; }
    public Long getOrderId() { return orderId; }
    public void setOrderId(Long orderId) { this.orderId = orderId; }
    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }
    public Long getCreatedAt() { return createdAt; }
    public void setCreatedAt(Long createdAt) { this.createdAt = createdAt; }
    public String getPaxName() { return paxName; }
    public void setPaxName(String paxName) { this.paxName = paxName; }
    public String getOrderCode() { return orderCode; }
    public void setOrderCode(String orderCode) { this.orderCode = orderCode; }
}
