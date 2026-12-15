package com.hsr;

import org.mybatis.spring.annotation.MapperScan;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.scheduling.annotation.EnableScheduling;

/**
 * 高铁购票系统后端入口。
 * - @MapperScan：扫描 MyBatis Mapper 接口（SQL 在 resources/mapper/*.xml）
 * - @EnableScheduling：开启定时任务（支付超时取消 + 候补截止作废 + 已乘车流转）
 */
@SpringBootApplication
@MapperScan("com.hsr.mapper")
@EnableScheduling
public class HsrApplication {
    public static void main(String[] args) {
        SpringApplication.run(HsrApplication.class, args);
    }
}
