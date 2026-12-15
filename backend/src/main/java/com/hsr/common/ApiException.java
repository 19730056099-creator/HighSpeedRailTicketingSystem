package com.hsr.common;

import java.util.Map;

/**
 * 业务异常：code 对齐 frontend-api-needs.md §1.1 的错误码表，
 * message 是可直接展示给用户的中文（发生了什么 + 该怎么办），
 * data 为可选补充（如 SEAT_CONFLICT 的 { seat, from, to, order }）。
 */
public class ApiException extends RuntimeException {

    private final String code;
    private final int httpStatus;
    private final Map<String, Object> data;

    public ApiException(String code, int httpStatus, String message) {
        this(code, httpStatus, message, null);
    }

    public ApiException(String code, int httpStatus, String message, Map<String, Object> data) {
        super(message);
        this.code = code;
        this.httpStatus = httpStatus;
        this.data = data;
    }

    public String getCode() { return code; }
    public int getHttpStatus() { return httpStatus; }
    public Map<String, Object> getData() { return data; }

    /* ---- 常用错误快捷构造（code / HTTP 状态与前端约定一致） ---- */

    public static ApiException badLogin(String msg) {
        return new ApiException("BAD_LOGIN", 400, msg);
    }
    public static ApiException dupUser(String msg) {
        return new ApiException("DUP_USER", 409, msg);
    }
    public static ApiException auth(String msg) {
        return new ApiException("AUTH", 401, msg);
    }
    public static ApiException forbidden() {
        return new ApiException("FORBIDDEN", 403, "没有权限执行该操作，请用对应角色账号登录。");
    }
    public static ApiException badQuery(String msg) {
        return new ApiException("BAD_QUERY", 400, msg);
    }
    public static ApiException badTrain(String msg) {
        return new ApiException("BAD_TRAIN", 400, msg);
    }
    public static ApiException badOrder(String msg) {
        return new ApiException("BAD_ORDER", 400, msg);
    }
    public static ApiException badStatus(String msg) {
        return new ApiException("BAD_STATUS", 409, msg);
    }
    public static ApiException badPax(String msg) {
        return new ApiException("BAD_PAX", 400, msg);
    }
    public static ApiException badDeadline(String msg) {
        return new ApiException("BAD_DEADLINE", 400, msg);
    }
    public static ApiException notFound(String msg) {
        return new ApiException("NOT_FOUND", 404, msg);
    }
    public static ApiException trainStopped(String msg) {
        return new ApiException("TRAIN_STOPPED", 409, msg);
    }
    public static ApiException seatConflict(String seat, String from, String to, String order) {
        return new ApiException("SEAT_CONFLICT", 409,
                "该座位这段区间刚被买走，请重新选座",
                Map.of("seat", seat, "from", from, "to", to, "order", order));
    }
    public static ApiException orderExpired(String msg) {
        return new ApiException("ORDER_EXPIRED", 409, msg);
    }
}
