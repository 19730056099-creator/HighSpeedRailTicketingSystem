package com.hsr.model;

/** waitlist 表行 */
public class WlRow {
    private Long id;
    private String code;           // 对外候补号 HBxx
    private Long userId;
    private String fromName;
    private String toName;
    private int a;
    private int b;
    private String travelDate;
    private String cls;
    private long deadline;
    private long createdAt;
    private String status;
    private Long fulfilledOrderId;
    private String fulfilledOrderCode;   // 查询时 join 出的订单号

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }
    public String getCode() { return code; }
    public void setCode(String code) { this.code = code; }
    public Long getUserId() { return userId; }
    public void setUserId(Long userId) { this.userId = userId; }
    public String getFromName() { return fromName; }
    public void setFromName(String fromName) { this.fromName = fromName; }
    public String getToName() { return toName; }
    public void setToName(String toName) { this.toName = toName; }
    public int getA() { return a; }
    public void setA(int a) { this.a = a; }
    public int getB() { return b; }
    public void setB(int b) { this.b = b; }
    public String getTravelDate() { return travelDate; }
    public void setTravelDate(String travelDate) { this.travelDate = travelDate; }
    public String getCls() { return cls; }
    public void setCls(String cls) { this.cls = cls; }
    public long getDeadline() { return deadline; }
    public void setDeadline(long deadline) { this.deadline = deadline; }
    public long getCreatedAt() { return createdAt; }
    public void setCreatedAt(long createdAt) { this.createdAt = createdAt; }
    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }
    public Long getFulfilledOrderId() { return fulfilledOrderId; }
    public void setFulfilledOrderId(Long fulfilledOrderId) { this.fulfilledOrderId = fulfilledOrderId; }
    public String getFulfilledOrderCode() { return fulfilledOrderCode; }
    public void setFulfilledOrderCode(String fulfilledOrderCode) { this.fulfilledOrderCode = fulfilledOrderCode; }
}
