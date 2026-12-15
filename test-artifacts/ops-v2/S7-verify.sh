#!/usr/bin/env bash
# 步骤7（修正版）：定点复验 v1.0.1 的 5 个修复是否真的跑在公网实例上
B=http://124.222.182.116
PASS=0; FAIL=0
chk(){ if echo "$3" | grep -q -- "$2"; then echo "✅ $1"; PASS=$((PASS+1)); else echo "❌ $1 ｜期望含「$2」｜实际: $3"; FAIL=$((FAIL+1)); fi; }
g(){ python3 -c "import sys,json;o=json.load(sys.stdin)
k='$1'.split('.')
for p in k:
    o=o[int(p)] if p.isdigit() else o.get(p,{})
print(o if not isinstance(o,(dict,list)) else json.dumps(o,ensure_ascii=False))" 2>/dev/null; }

PT=$(curl -s -m 20 -X POST $B/api/auth/login -H 'Content-Type: application/json' -d '{"username":"passenger","password":"123456"}' | g token)
AT=$(curl -s -m 20 -X POST $B/api/auth/login -H 'Content-Type: application/json' -d '{"username":"admin","password":"123456"}' | g token)
echo "登录：passenger token=${#PT} 字符 / admin token=${#AT} 字符"
PH="Authorization: Bearer $PT"; AH="Authorization: Bearer $AT"; JH="Content-Type: application/json"

echo "=== 复验1 OBS-06 候补错误文案分档（旧 jar 三种错误共用一句）==="
for body in '{"from":"","to":"","date":"2027-01-08","cls":"二等座","deadline":"2027-01-07"}' '{"date":"2027-01-08","cls":"二等座","deadline":"2027-01-07"}'; do
  R=$(curl -s -m 20 -X POST $B/api/waitlist -H "$PH" -H "$JH" -d "$body"); chk "空/缺站名 → 请填写出发站和到达站。" "请填写出发站和到达站" "$R"; done
R=$(curl -s -m 20 -X POST $B/api/waitlist -H "$PH" -H "$JH" -d '{"from":"火星站","to":"上海","date":"2027-01-08","cls":"二等座","deadline":"2027-01-07"}'); chk "不在线路的站 → 线路提示" "暂时只支持" "$R"
R=$(curl -s -m 20 -X POST $B/api/waitlist -H "$PH" -H "$JH" -d '{"from":"上海","to":"北京","date":"2027-01-08","cls":"二等座","deadline":"2027-01-07"}'); chk "反向区间 → 出发站必须在到达站之前" "出发站必须在到达站之前" "$R"

echo "=== 复验2 BUG-18 null/缺字段不再 500 ==="
R=$(curl -s -m 20 -X POST $B/api/waitlist -H "$PH" -H "$JH" -d '{"from":"北京","to":"上海","date":"2027-01-08","deadline":"2027-01-07"}'); chk "不传 cls → 请选择席别。" "请选择席别" "$R"
R=$(curl -s -m 20 -X POST $B/api/waitlist -H "$PH" -H "$JH" -d '{"from":null,"to":null,"date":"2027-01-08","cls":null,"deadline":"2027-01-07"}'); chk "显式 null → 400 中文提示" "请填写出发站和到达站" "$R"
R=$(curl -s -m 20 -X POST $B/api/waitlist -H "$PH" -H "$JH" -d '{"from":"北京","to":"上海","date":"2027-01-08","cls":"无座","deadline":"2027-01-07"}'); chk "席别不合法提示" "席别不合法" "$R"

echo "=== 复验3 BUG-19 未映射路径 404 / 方法不支持 405（旧 jar 一律 500）==="
R=$(curl -s -m 20 -o /dev/null -w '%{http_code}' -H "$PH" $B/api/never-registered); chk "带令牌 GET /api/never-registered → 404" "404" "$R"
R=$(curl -s -m 20 -w ' [%{http_code}]' -X DELETE $B/api/auth/login); chk "DELETE /api/auth/login → 405" "405" "$R"
R=$(curl -s -m 20 -w ' [%{http_code}]' -X POST $B/api/orders/mine -H "$PH"); chk "POST /api/orders/mine → 405" "405" "$R"
R=$(curl -s -m 20 -o /dev/null -w '%{http_code}' $B/api/never-registered); echo "  （无令牌访问同一未知路径 → $R，鉴权先于路由，属预期）"

echo "=== 复验4 BUG-20 看板今日平均上座率不再 0.0% ==="
D=$(curl -s -m 25 -H "$AH" $B/api/admin/dashboard)
echo "$D" | python3 -c "
import sys,json;d=json.load(sys.stdin)
for k in d['kpis']: print('  KPI:',k['k'],'=',k['v'],'|',k.get('s',''))
print('  热力图今日列:',[r[0] for r in d['heat']['rows']])" 2>/dev/null
LR=$(echo "$D" | python3 -c "import sys,json;d=json.load(sys.stdin);print([k['v'] for k in d['kpis'] if '上座率' in k['k']][0])" 2>/dev/null)
if [ -n "$LR" ] && [ "$LR" != "0.0%" ]; then echo "✅ BUG-20：上座率 = $LR（旧 jar 恒为 0.0%）"; PASS=$((PASS+1)); else echo "❌ BUG-20 未生效：[$LR]"; FAIL=$((FAIL+1)); fi

echo "=== 复验5 BUG-22 新登记候补号为四位 HB00xx（当场取消，不留脏数据）==="
W=$(curl -s -m 20 -X POST $B/api/waitlist -H "$PH" -H "$JH" -d '{"from":"北京","to":"上海","date":"2027-01-08","cls":"二等座","deadline":"2027-01-07"}'); echo "  登记响应: $(echo "$W" | head -c 200)"
CODE=$(echo "$W" | g code); chk "候补号 = HB0003（四位新规则，非 HB3/HB21 旧形状）" "HB0003" "$CODE"
R=$(curl -s -m 20 -X POST $B/api/waitlist/$CODE/cancel -H "$PH"); echo "  取消响应: $(echo "$R" | head -c 160)"; chk "取消成功（状态变已作废）" "已作废" "$R"
M=$(curl -s -m 20 -H "$PH" $B/api/waitlist/mine | g list); echo "  本人候补列表: $(echo "$M" | head -c 200)"

echo "=== 复验6 权限与主流程未被打破 ==="
R=$(curl -s -m 20 -o /dev/null -w '%{http_code}' -H "$PH" $B/api/admin/dashboard); chk "乘客访问管理端 → 403" "403" "$R"
R=$(curl -s -m 20 -o /dev/null -w '%{http_code}' $B/api/waitlist/mine); chk "无令牌 → 401" "401" "$R"
S=$(curl -s -m 25 "$B/api/trains/search?from=%E5%8C%97%E4%BA%AC&to=%E4%B8%8A%E6%B5%B7&date=2027-01-08"); chk "查票正常返回车次" '"no":"G1"' "$S"
echo "=== 汇总 ==="; echo "通过 $PASS 项 / 失败 $FAIL 项"
