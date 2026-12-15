package com.hsr.controller;

import com.hsr.dto.WlDtos;
import com.hsr.service.WaitlistService;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/** 候补：登记 / 查询 / 取消（兑现由后端自动完成，无前端触发接口） */
@RestController
@RequestMapping("/api/waitlist")
public class WaitlistController {

    private final WaitlistService waitlistService;

    public WaitlistController(WaitlistService waitlistService) {
        this.waitlistService = waitlistService;
    }

    @GetMapping("/mine")
    public List<WlDtos.WlDto> mine() {
        return waitlistService.mine();
    }

    @PostMapping
    public WlDtos.WlDto submit(@RequestBody WlDtos.WlReq req) {
        return waitlistService.submit(req);
    }

    @PostMapping("/{id}/cancel")
    public WlDtos.WlDto cancel(@PathVariable String id) {
        return waitlistService.cancel(id);
    }
}
