package com.hsr.service;

import com.hsr.model.OrderPaxRow;
import com.hsr.model.OrderRow;
import com.hsr.model.OpRow;
import com.hsr.model.TrainAgg;
import com.hsr.dto.OrderDtos;
import com.hsr.mapper.OpMapper;
import com.hsr.mapper.OrderMapper;
import com.hsr.rules.Rules;
import org.springframework.stereotype.Component;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;

/**
 * 订单 → DTO 组装器（字段逐一对照前端 mock.js 的订单对象）。
 * 订单行（OrderRow）不含乘车人/操作记录，组装时按需补查。
 */
@Component
public class OrderAssembler {

    private final OrderMapper orderMapper;
    private final OpMapper opMapper;

    public OrderAssembler(OrderMapper orderMapper, OpMapper opMapper) {
        this.orderMapper = orderMapper;
        this.opMapper = opMapper;
    }

    /** 乘车人快照（下单/兑现时写入） */
    public record PaxSnapshot(Long paxId, String name, String idno, String seat) {}

    public OrderDtos.OrderDto toDto(OrderRow o, TrainAgg t, boolean withPaxDetails) {
        List<OrderPaxRow> paxes = orderMapper.findPaxes(o.getId());
        List<OpRow> ops = opMapper.findByOrder(o.getId());

        List<String> seats = new ArrayList<>();
        List<String> names = new ArrayList<>();
        List<String> paxIds = new ArrayList<>();
        List<OrderDtos.PaxDetail> paxDetails = new ArrayList<>();
        for (OrderPaxRow p : paxes) {
            seats.add(p.getSeat());
            names.add(p.getName());
            paxIds.add(p.getPaxId() == null ? null : String.valueOf(p.getPaxId()));
            if (withPaxDetails) {
                paxDetails.add(new OrderDtos.PaxDetail(p.getName(), Rules.maskId(p.getIdno())));
            }
        }

        List<OrderDtos.OpDto> opDtos = new ArrayList<>();
        for (OpRow op : ops) {
            opDtos.add(new OrderDtos.OpDto(op.getAt(), op.getText()));
        }

        OrderDtos.RebookDto rebook = o.getRebookFromTrain() == null ? null
                : new OrderDtos.RebookDto(o.getRebookFromTrain(), o.getRebookDiff(), o.getRebookAt());

        return new OrderDtos.OrderDto(
                o.getCode(),
                o.getUsername(),
                o.getTrainNo(),
                o.getCls(),
                seats,
                o.getA(),
                o.getB(),
                t == null ? null : t.stopName(o.getA()),
                t == null ? null : t.stopName(o.getB()),
                o.getStatus(),
                o.getDepartAt(),
                o.getCreatedAt(),
                o.getExpireAt(),
                o.getAmount(),
                names,
                paxIds,
                o.getRefundFee(),
                o.getRefundTierLabel(),
                rebook,
                opDtos,
                withPaxDetails ? paxDetails : null);
    }
}
