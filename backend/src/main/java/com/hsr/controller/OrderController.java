package com.hsr.controller;

import com.hsr.dto.OrderDtos;
import com.hsr.service.OrderService;
import com.hsr.service.RebookService;
import com.hsr.service.RefundService;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/** 订单：下单 / 支付 / 取消 / 查询 / 退票 / 改签（均需登录） */
@RestController
@RequestMapping("/api/orders")
public class OrderController {

    private final OrderService orderService;
    private final RefundService refundService;
    private final RebookService rebookService;

    public OrderController(OrderService orderService, RefundService refundService,
                           RebookService rebookService) {
        this.orderService = orderService;
        this.refundService = refundService;
        this.rebookService = rebookService;
    }

    @PostMapping
    public OrderDtos.OrderDto create(@RequestBody OrderDtos.CreateOrderReq req) {
        return orderService.create(req);
    }

    @GetMapping("/mine")
    public List<OrderDtos.OrderDto> mine(@RequestParam(required = false) String status,
                                         @RequestParam(required = false) String from,
                                         @RequestParam(required = false) String to) {
        return orderService.mine(status, from, to);
    }

    @GetMapping("/{id}")
    public OrderDtos.OrderDto get(@PathVariable String id) {
        return orderService.get(id);
    }

    @PostMapping("/{id}/pay")
    public OrderDtos.OrderDto pay(@PathVariable String id) {
        return orderService.pay(id);
    }

    @PostMapping("/{id}/cancel")
    public OrderDtos.CancelResultDto cancel(@PathVariable String id) {
        return orderService.cancel(id);
    }

    @GetMapping("/{id}/refund-quote")
    public OrderDtos.RefundQuoteDto refundQuote(@PathVariable String id) {
        return refundService.quote(id);
    }

    @PostMapping("/{id}/refund")
    public OrderDtos.RefundResultDto refund(@PathVariable String id) {
        return refundService.refund(id);
    }

    @GetMapping("/{id}/rebook-options")
    public OrderDtos.RebookOptionsDto rebookOptions(@PathVariable String id) {
        return rebookService.options(id);
    }

    @PostMapping("/{id}/rebook")
    public OrderDtos.RebookResultDto rebook(@PathVariable String id,
                                            @RequestBody OrderDtos.RebookReq req) {
        return rebookService.rebook(id, req);
    }
}
