package com.hsr.model;

/** order_passenger 表行（下单时姓名/证件快照） */
public class OrderPaxRow {
    private Long id;
    private Long orderId;
    private Long paxId;
    private String name;
    private String idno;
    private String seat;

    public OrderPaxRow() {}
    public OrderPaxRow(Long orderId, Long paxId, String name, String idno, String seat) {
        this.orderId = orderId; this.paxId = paxId; this.name = name;
        this.idno = idno; this.seat = seat;
    }

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }
    public Long getOrderId() { return orderId; }
    public void setOrderId(Long orderId) { this.orderId = orderId; }
    public Long getPaxId() { return paxId; }
    public void setPaxId(Long paxId) { this.paxId = paxId; }
    public String getName() { return name; }
    public void setName(String name) { this.name = name; }
    public String getIdno() { return idno; }
    public void setIdno(String idno) { this.idno = idno; }
    public String getSeat() { return seat; }
    public void setSeat(String seat) { this.seat = seat; }
}
