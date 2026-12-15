package com.hsr.common;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DeadlockLoserDataAccessException;
import org.springframework.http.ResponseEntity;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.servlet.resource.NoResourceFoundException;

import java.util.Map;

/**
 * 全局错误出口：所有异常统一转成
 * HTTP 4xx/5xx + { code, message, data? }（frontend-api-needs.md §1.1）。
 * message 均为可直接展示的中文。
 */
@RestControllerAdvice
public class GlobalExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(GlobalExceptionHandler.class);

    @ExceptionHandler(ApiException.class)
    public ResponseEntity<Map<String, Object>> onApi(ApiException e) {
        Map<String, Object> body = e.getData() == null
                ? Map.of("code", e.getCode(), "message", e.getMessage())
                : Map.of("code", e.getCode(), "message", e.getMessage(), "data", e.getData());
        return ResponseEntity.status(e.getHttpStatus()).body(body);
    }

    /** 并发抢座时的死锁回滚：InnoDB 检测到死锁会牺牲一个事务，向前端报"手慢了"而不是 500 */
    @ExceptionHandler(DeadlockLoserDataAccessException.class)
    public ResponseEntity<Map<String, Object>> onDeadlock(DeadlockLoserDataAccessException e) {
        log.warn("并发下单触发死锁回滚：{}", e.getMessage());
        return ResponseEntity.status(409).body(Map.of(
                "code", "SEAT_CONFLICT",
                "message", "抢票人数太多，本次提交未成功，请重新选座提交。"));
    }

    @ExceptionHandler({MethodArgumentNotValidException.class, MissingServletRequestParameterException.class})
    public ResponseEntity<Map<String, Object>> onBadParam(Exception e) {
        return ResponseEntity.status(400).body(Map.of(
                "code", "BAD_QUERY",
                "message", "请求参数不完整，请检查后重试。"));
    }

    /** 未映射路径 → 404（BUG-19：原先落到 Exception 兜底变 500） */
    @ExceptionHandler(NoResourceFoundException.class)
    public ResponseEntity<Map<String, Object>> onNoResource(NoResourceFoundException e) {
        return ResponseEntity.status(404).body(Map.of(
                "code", "NOT_FOUND",
                "message", "接口不存在，请检查请求路径。"));
    }

    /** 路径存在但请求方法不支持 → 405（BUG-19） */
    @ExceptionHandler(HttpRequestMethodNotSupportedException.class)
    public ResponseEntity<Map<String, Object>> onMethodNotSupported(HttpRequestMethodNotSupportedException e) {
        return ResponseEntity.status(405).body(Map.of(
                "code", "METHOD_NOT_ALLOWED",
                "message", "该接口不支持此请求方法。"));
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<Map<String, Object>> onUnknown(Exception e) {
        log.error("服务内部错误", e);
        return ResponseEntity.status(500).body(Map.of(
                "code", "INTERNAL",
                "message", "服务暂时不可用，请稍后重试。"));
    }
}
