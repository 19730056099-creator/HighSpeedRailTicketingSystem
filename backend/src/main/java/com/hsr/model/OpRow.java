package com.hsr.model;

/** op_log 表行（操作日志，PRD A8） */
public class OpRow {
    private Long id;
    private Long orderId;
    private Long userId;
    private String action;
    private String text;
    private long at;

    public OpRow() {}
    public OpRow(Long orderId, Long userId, String action, String text, long at) {
        this.orderId = orderId; this.userId = userId; this.action = action;
        this.text = text; this.at = at;
    }

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }
    public Long getOrderId() { return orderId; }
    public void setOrderId(Long orderId) { this.orderId = orderId; }
    public Long getUserId() { return userId; }
    public void setUserId(Long userId) { this.userId = userId; }
    public String getAction() { return action; }
    public void setAction(String action) { this.action = action; }
    public String getText() { return text; }
    public void setText(String text) { this.text = text; }
    public long getAt() { return at; }
    public void setAt(long at) { this.at = at; }
}
