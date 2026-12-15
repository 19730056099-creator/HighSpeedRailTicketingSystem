package com.hsr.controller;

import com.hsr.auth.UserContext;
import com.hsr.dto.AdminDtos;
import com.hsr.dto.OrderDtos;
import com.hsr.dto.TrainDtos;
import com.hsr.service.AdminService;
import com.hsr.service.DashboardService;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/** 管理端（仅 admin 角色，AuthInterceptor 已按路径拦截） */
@RestController
@RequestMapping("/api/admin")
public class AdminController {

    private final AdminService adminService;
    private final DashboardService dashboardService;

    public AdminController(AdminService adminService, DashboardService dashboardService) {
        this.adminService = adminService;
        this.dashboardService = dashboardService;
    }

    @GetMapping("/trains")
    public List<TrainDtos.TrainItem> trains() {
        UserContext.requireAdmin();
        return adminService.trains();
    }

    @PostMapping("/trains")
    public TrainDtos.TrainItem createTrain(@RequestBody AdminDtos.SaveTrainReq req) {
        UserContext.requireAdmin();
        return adminService.saveTrain(req, true);   // 新增：重复车次号 → BAD_TRAIN（BUG-13）
    }

    @PutMapping("/trains/{no}")
    public TrainDtos.TrainItem updateTrain(@PathVariable String no,
                                           @RequestBody AdminDtos.SaveTrainReq req) {
        UserContext.requireAdmin();
        // 路径车次号优先
        AdminDtos.SaveTrainReq fixed = new AdminDtos.SaveTrainReq(no, req.stops(), req.price());
        return adminService.saveTrain(fixed, false);   // 编辑：只更新已存在车次
    }

    @PostMapping("/trains/{no}/status")
    public TrainDtos.TrainItem setTrainStatus(@PathVariable String no,
                                              @RequestBody AdminDtos.TrainStatusReq req) {
        UserContext.requireAdmin();
        return adminService.setTrainStatus(no, req.status());
    }

    @GetMapping("/orders")
    public List<OrderDtos.OrderDto> orders(@RequestParam(required = false) String q,
                                           @RequestParam(required = false) String status,
                                           @RequestParam(required = false) String date) {
        UserContext.requireAdmin();
        return adminService.orders(q, status, date);
    }

    @GetMapping("/seat-occupancy")
    public AdminDtos.SeatOccResult seatOcc(@RequestParam String trainNo,
                                           @RequestParam String date,
                                           @RequestParam String cls) {
        UserContext.requireAdmin();
        return adminService.seatOcc(trainNo, date, cls);
    }

    @GetMapping("/dashboard")
    public AdminDtos.DashboardDto dashboard() {
        UserContext.requireAdmin();
        return dashboardService.dashboard();
    }
}
