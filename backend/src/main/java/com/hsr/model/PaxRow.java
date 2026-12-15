package com.hsr.model;

/** passenger 表行（常用乘车人） */
public class PaxRow {
    private Long id;
    private Long ownerId;
    private String name;
    private String type;
    private String idno;
    private String phone;
    private boolean self;

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }
    public Long getOwnerId() { return ownerId; }
    public void setOwnerId(Long ownerId) { this.ownerId = ownerId; }
    public String getName() { return name; }
    public void setName(String name) { this.name = name; }
    public String getType() { return type; }
    public void setType(String type) { this.type = type; }
    public String getIdno() { return idno; }
    public void setIdno(String idno) { this.idno = idno; }
    public String getPhone() { return phone; }
    public void setPhone(String phone) { this.phone = phone; }
    public boolean isSelf() { return self; }
    public void setSelf(boolean self) { this.self = self; }
}
