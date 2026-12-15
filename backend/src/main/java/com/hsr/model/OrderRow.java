package com.hsr.model;

import java.util.ArrayList;
import java.util.List;

/** orders 表行 */
public class OrderRow {
    private Long id;
    private String code;           // 对外订单号 HTyyyyMMddNNN23
    private Long userId;
    private Long trainId;
    private String trainNo;        // 冗余快照，改签时更新
    private String cls;
    private int a;
    private int b;
    private double amount;
    private String status;
    private long departAt;
    private String travelDate;
    private long createdAt;
    private long expireAt;
    private Long paidAt;
    private Double refundFee;
    private Double refundBack;
    private String refundTierLabel;
    private String rebookFromTrain;
    private Double rebookDiff;
    private Long rebookAt;
    private List<OrderPaxRow> paxes = new ArrayList<>();  // 订单乘车人（查询时组装）
    private String username;                            // 冗余：下单用户名（列表/管理端展示）

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }
    public String getCode() { return code; }
    public void setCode(String code) { this.code = code; }
    public Long getUserId() { return userId; }
    public void setUserId(Long userId) { this.userId = userId; }
    public Long getTrainId() { return trainId; }
    public void setTrainId(Long trainId) { this.trainId = trainId; }
    public String getTrainNo() { return trainNo; }
    public void setTrainNo(String trainNo) { this.trainNo = trainNo; }
    public String getCls() { return cls; }
    public void setCls(String cls) { this.cls = cls; }
    public int getA() { return a; }
    public void setA(int a) { this.a = a; }
    public int getB() { return b; }
    public void setB(int b) { this.b = b; }
    public double getAmount() { return amount; }
    public void setAmount(double amount) { this.amount = amount; }
    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }
    public long getDepartAt() { return departAt; }
    public void setDepartAt(long departAt) { this.departAt = departAt; }
    public String getTravelDate() { return travelDate; }
    public void setTravelDate(String travelDate) { this.travelDate = travelDate; }
    public long getCreatedAt() { return createdAt; }
    public void setCreatedAt(long createdAt) { this.createdAt = createdAt; }
    public long getExpireAt() { return expireAt; }
    public void setExpireAt(long expireAt) { this.expireAt = expireAt; }
    public Long getPaidAt() { return paidAt; }
    public void setPaidAt(Long paidAt) { this.paidAt = paidAt; }
    public Double getRefundFee() { return refundFee; }
    public void setRefundFee(Double refundFee) { this.refundFee = refundFee; }
    public Double getRefundBack() { return refundBack; }
    public void setRefundBack(Double refundBack) { this.refundBack = refundBack; }
    public String getRefundTierLabel() { return refundTierLabel; }
    public void setRefundTierLabel(String refundTierLabel) { this.refundTierLabel = refundTierLabel; }
    public String getRebookFromTrain() { return rebookFromTrain; }
    public void setRebookFromTrain(String rebookFromTrain) { this.rebookFromTrain = rebookFromTrain; }
    public Double getRebookDiff() { return rebookDiff; }
    public void setRebookDiff(Double rebookDiff) { this.rebookDiff = rebookDiff; }
    public Long getRebookAt() { return rebookAt; }
    public void setRebookAt(Long rebookAt) { this.rebookAt = rebookAt; }
    public List<OrderPaxRow> getPaxes() { return paxes; }
    public void setPaxes(List<OrderPaxRow> paxes) { this.paxes = paxes; }
    public String getUsername() { return username; }
    public void setUsername(String username) { this.username = username; }
}
