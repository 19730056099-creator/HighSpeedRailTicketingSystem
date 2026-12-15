package com.hsr.controller;

import com.hsr.dto.PaxDtos;
import com.hsr.service.PassengerService;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/** 常用乘车人（本人数据） */
@RestController
@RequestMapping("/api/passengers")
public class PassengerController {

    private final PassengerService passengerService;

    public PassengerController(PassengerService passengerService) {
        this.passengerService = passengerService;
    }

    @GetMapping
    public List<PaxDtos.PaxDto> list() {
        return passengerService.list();
    }

    @PostMapping
    public PaxDtos.PaxDto save(@RequestBody PaxDtos.SavePaxReq req) {
        return passengerService.save(req);
    }

    @PutMapping("/{id}")
    public PaxDtos.PaxDto update(@PathVariable String id, @RequestBody PaxDtos.SavePaxReq req) {
        return passengerService.save(new PaxDtos.SavePaxReq(id, req.name(), req.type(),
                req.idno(), req.phone()));
    }

    @DeleteMapping("/{id}")
    public Object delete(@PathVariable String id) {
        passengerService.delete(id);
        return java.util.Map.of("ok", true);
    }
}
