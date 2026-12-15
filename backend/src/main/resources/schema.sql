-- =====================================================================
-- 高铁购票系统 · MySQL 建表脚本（DDL）
-- 设计说明见 backend/DB_Schema.md。所有语句幂等（IF NOT EXISTS），可重复执行。
-- 字符集 utf8mb4；引擎 InnoDB（事务 / 行锁 / next-key lock 的前提）。
-- 时间统一用 BIGINT 存毫秒时间戳：与前端毫秒时间戳直通，避免时区与格式转换问题。
-- =====================================================================

-- 1. 用户（员工名册：谁能登录、是什么角色）
CREATE TABLE IF NOT EXISTS `user` (
  `id`        BIGINT       NOT NULL AUTO_INCREMENT,
  `username`  VARCHAR(32)  NOT NULL,
  `name`      VARCHAR(32)  NOT NULL,
  `role`      VARCHAR(16)  NOT NULL DEFAULT 'passenger' COMMENT 'passenger=乘客 / admin=管理员',
  `pwd_hash`  VARCHAR(72)  NOT NULL COMMENT 'BCrypt 加盐哈希，绝不存明文',
  `created_at` BIGINT      NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_username` (`username`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='用户';

-- 2. 常用乘车人（每位乘客的随行名单，归属 user）
CREATE TABLE IF NOT EXISTS `passenger` (
  `id`        BIGINT       NOT NULL AUTO_INCREMENT,
  `owner_id`  BIGINT       NOT NULL COMMENT '归属用户 user.id',
  `name`      VARCHAR(32)  NOT NULL,
  `type`      VARCHAR(16)  NOT NULL DEFAULT '居民身份证',
  `idno`      VARCHAR(18)  NOT NULL,
  `phone`     VARCHAR(11)  NOT NULL,
  `self`      TINYINT(1)   NOT NULL DEFAULT 0 COMMENT '1=用户本人，不可删除',
  PRIMARY KEY (`id`),
  KEY `idx_owner` (`owner_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='常用乘车人';

-- 3. 车次（一趟列车一行）
CREATE TABLE IF NOT EXISTS `train` (
  `id`     BIGINT      NOT NULL AUTO_INCREMENT,
  `no`     VARCHAR(8)  NOT NULL COMMENT '车次号，如 G1',
  `status` VARCHAR(8)  NOT NULL DEFAULT '运营中' COMMENT '运营中 / 已停运',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_no` (`no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='车次';

-- 4. 车次经停站（站序 seq 从 0 开始，按顺序排）
CREATE TABLE IF NOT EXISTS `train_stop` (
  `id`        BIGINT       NOT NULL AUTO_INCREMENT,
  `train_id`  BIGINT       NOT NULL,
  `seq`       INT          NOT NULL COMMENT '站序：0..n-1',
  `name`      VARCHAR(16)  NOT NULL,
  `arr`       VARCHAR(5)   NULL COMMENT '到达时刻 HH:mm，首站为 NULL',
  `dep`       VARCHAR(5)   NULL COMMENT '出发时刻 HH:mm，末站为 NULL',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_train_seq` (`train_id`, `seq`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='车次经停站';

-- 5. 席别区段票价（每席别 × 每相邻两站一条；区间票价=逐段求和）
CREATE TABLE IF NOT EXISTS `train_price` (
  `id`        BIGINT         NOT NULL AUTO_INCREMENT,
  `train_id`  BIGINT         NOT NULL,
  `cls`       VARCHAR(8)     NOT NULL COMMENT '二等座 / 一等座 / 商务座',
  `seg`       INT            NOT NULL COMMENT '区段号：站seg→站seg+1',
  `price`     DECIMAL(10,2)  NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_train_cls_seg` (`train_id`, `cls`, `seg`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='席别区段票价';

-- 6. 订单主表
CREATE TABLE IF NOT EXISTS `orders` (
  `id`                 BIGINT         NOT NULL AUTO_INCREMENT,
  `code`               VARCHAR(20)    NOT NULL COMMENT '对外订单号 HTyyyyMMddNNN23',
  `user_id`            BIGINT         NOT NULL,
  `train_id`           BIGINT         NOT NULL COMMENT '当前车次（改签会更新）',
  `train_no`           VARCHAR(8)     NOT NULL COMMENT '冗余车次号（改签时更新）',
  `cls`                VARCHAR(8)     NOT NULL,
  `a`                  INT            NOT NULL COMMENT '上车站序',
  `b`                  INT            NOT NULL COMMENT '下车站序，区间记 [a,b) 左闭右开',
  `amount`             DECIMAL(10,2)  NOT NULL COMMENT '订单总额 = 区间票价 × 人数',
  `status`             VARCHAR(8)     NOT NULL COMMENT '待支付/已支付/已乘车/已退票/已取消',
  `depart_at`          BIGINT         NOT NULL COMMENT '开车时间毫秒时间戳（退票分档依据）',
  `travel_date`        VARCHAR(10)    NOT NULL COMMENT '乘车日期 YYYY-MM-DD（冗余，加速区间查询）',
  `created_at`         BIGINT         NOT NULL,
  `expire_at`          BIGINT         NOT NULL COMMENT '待支付 30 分钟超时线',
  `paid_at`            BIGINT         NULL,
  `refund_fee`         DECIMAL(10,2)  NULL COMMENT '退票手续费（退票当时落库，不再漂移）',
  `refund_back`        DECIMAL(10,2)  NULL COMMENT '实退金额',
  `refund_tier_label`  VARCHAR(64)    NULL COMMENT '命中档位原文',
  `rebook_from_train`  VARCHAR(8)     NULL COMMENT '改签：原车次号',
  `rebook_diff`        DECIMAL(10,2)  NULL COMMENT '改签差价（正=补，负=退）',
  `rebook_at`          BIGINT         NULL COMMENT '改签时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_code` (`code`),
  KEY `idx_user_created` (`user_id`, `created_at`),
  KEY `idx_status_expire` (`status`, `expire_at`) COMMENT 'sweep 扫过期待支付',
  KEY `idx_train_date` (`train_id`, `travel_date`),
  KEY `idx_trainno_date` (`train_no`, `travel_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='订单主表';

-- 7. 订单乘车人（一单可多人，每人一座；姓名/证件号为下单时快照）
CREATE TABLE IF NOT EXISTS `order_passenger` (
  `id`        BIGINT       NOT NULL AUTO_INCREMENT,
  `order_id`  BIGINT       NOT NULL,
  `pax_id`    BIGINT       NULL COMMENT '来源 passenger.id（其他乘客种子订单可为 NULL）',
  `name`      VARCHAR(32)  NOT NULL,
  `idno`      VARCHAR(18)  NULL,
  `seat`      VARCHAR(4)   NOT NULL COMMENT '座位号，如 05A',
  PRIMARY KEY (`id`),
  KEY `idx_order` (`order_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='订单乘车人';

-- 8. 座位区间占用（⭐ 核心亮点表：分段复用）
--    同一趟车同一天同一个座位可以有多条互不重叠的 [a,b) 记录；
--    冲突判定：newStart < oldEnd && newEnd > oldStart；
--    status 随订单状态同步更新：已退票/已取消/已改签的记录视为"不占座"。
CREATE TABLE IF NOT EXISTS `seat_occupancy` (
  `id`          BIGINT       NOT NULL AUTO_INCREMENT,
  `train_id`    BIGINT       NOT NULL,
  `travel_date` VARCHAR(10)  NOT NULL,
  `cls`         VARCHAR(8)   NOT NULL,
  `seat`        VARCHAR(4)   NOT NULL COMMENT '座位号，如 05A',
  `a`           INT          NOT NULL,
  `b`           INT          NOT NULL,
  `order_id`    BIGINT       NOT NULL,
  `status`      VARCHAR(8)   NOT NULL COMMENT '与订单状态同步；另含已改签（原区间释放）',
  `pax_name`    VARCHAR(32)  NULL COMMENT '乘车人姓名快照（下单/改签时写入；历史空值回退 join order_passenger）',
  `created_at`  BIGINT       NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_q` (`train_id`, `travel_date`, `cls`, `seat`) COMMENT '座位图/占用表/加锁入口',
  KEY `idx_order` (`order_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='座位区间占用（分段复用核心表）';

-- 9. 候补（等位叫号单：按登记顺序自动兑现）
CREATE TABLE IF NOT EXISTS `waitlist` (
  `id`                BIGINT       NOT NULL AUTO_INCREMENT,
  `code`              VARCHAR(12)  NOT NULL COMMENT '对外候补号 HBxx',
  `user_id`           BIGINT       NOT NULL,
  `from_name`         VARCHAR(16)  NOT NULL,
  `to_name`           VARCHAR(16)  NOT NULL,
  `a`                 INT          NOT NULL,
  `b`                 INT          NOT NULL,
  `travel_date`       VARCHAR(10)  NOT NULL,
  `cls`               VARCHAR(8)   NOT NULL,
  `deadline`          BIGINT       NOT NULL COMMENT '截止时间毫秒时间戳',
  `created_at`        BIGINT       NOT NULL COMMENT '排队顺序依据',
  `status`            VARCHAR(8)   NOT NULL COMMENT '排队中 / 已兑现 / 已作废',
  `fulfilled_order_id` BIGINT      NULL COMMENT '兑现后生成的订单',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_code` (`code`),
  KEY `idx_user` (`user_id`),
  KEY `idx_match` (`status`, `cls`, `travel_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='候补购票';

-- 10. 操作日志（登录/下单/支付/取消/退票/改签/超时，PRD A8）
CREATE TABLE IF NOT EXISTS `op_log` (
  `id`        BIGINT        NOT NULL AUTO_INCREMENT,
  `order_id`  BIGINT        NULL,
  `user_id`   BIGINT        NULL,
  `action`    VARCHAR(32)   NOT NULL COMMENT 'LOGIN/CREATE/PAY/CANCEL/REFUND/REBOOK/TIMEOUT/RIDE/SEED',
  `text`      VARCHAR(255)  NOT NULL,
  `at`        BIGINT        NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_order` (`order_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='操作日志';
