package com.hsr.controller;

import com.hsr.dto.TrainDtos;
import com.hsr.service.TrainService;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

/** 查票 / 车次 / 座位图（公开只读） */
@RestController
@RequestMapping("/api/trains")
public class TrainController {

    private final TrainService trainService;

    public TrainController(TrainService trainService) {
        this.trainService = trainService;
    }

    @GetMapping("/search")
    public TrainDtos.SearchResult search(@RequestParam String from,
                                         @RequestParam String to,
                                         @RequestParam String date) {
        return trainService.search(from, to, date);
    }

    @GetMapping("/{no}")
    public TrainDtos.TrainItem detail(@PathVariable String no) {
        return trainService.detail(no);
    }

    @GetMapping("/{no}/availability")
    public Map<String, TrainDtos.ClsAvail> availability(@PathVariable String no,
                                                        @RequestParam String date,
                                                        @RequestParam int a,
                                                        @RequestParam int b) {
        return trainService.availability(no, date, a, b);
    }

    @GetMapping("/{no}/seats")
    public TrainDtos.SeatMapDto seatMap(@PathVariable String no,
                                        @RequestParam String date,
                                        @RequestParam String cls,
                                        @RequestParam int a,
                                        @RequestParam int b) {
        return trainService.seatMap(no, date, cls, a, b);
    }
}
