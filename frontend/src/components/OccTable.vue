<script setup>
/* 座位区间占用表（design-spec §8.4）：行=座位，列=相邻区段
   跨段记录起始段标"跨 N 段"，后续段"↳ 同上"；已退/已取消/已改签灰色删除线 */
defineProps({ segs: Array, rows: Array })
</script>

<template>
  <div class="table-wrap">
    <table class="tb seg-tb">
      <thead>
        <tr>
          <th style="width:110px">座位号</th>
          <th v-for="s in segs" :key="s.i" style="width:180px">{{ s.from }} → {{ s.to }}</th>
          <th style="width:110px">状态</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="r in rows" :key="r.seat">
          <td class="mono strong">{{ r.car }}{{ r.seat }}</td>
          <td v-for="(cell, ci) in r.cells" :key="ci">
            <span v-if="cell.type === 'none'" class="seg-none">—</span>
            <span v-else-if="cell.type === 'cont'" class="seg-none" :class="{ 'seg-dead': cell.dead }" :title="'该记录起始于 ' + cell.from">↳ 同上（跨段占用）</span>
            <div v-else class="seg-cell">
              <b :class="{ dead: cell.dead }">{{ cell.rec.by }} · #{{ cell.rec.order }}
                <span v-if="cell.span > 1" class="tag-cross">跨 {{ cell.span }} 段</span></b>
              <span>{{ cell.fromName }} → {{ cell.toName }}　{{ cell.rec.status }}</span>
            </div>
          </td>
          <td>
            <span v-if="r.used" class="pill g" style="height:20px"><i></i>有占用</span>
            <span v-else class="pill n" style="height:20px"><i></i>全空</span>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
