<script setup lang="ts">
/**
 * Full-bleed inline SVG theme patterns (zero external assets, zero absolute paths).
 * Exactly one layer is shown by CSS based on html[data-theme]; colors follow --pattern-rgb.
 * The `uid` prefix keeps <defs> ids unique when several instances coexist (page / stage / box).
 */
withDefaults(defineProps<{ uid: string; variant?: 'page' | 'stage' | 'box' }>(), { variant: 'page' });
</script>

<template>
  <svg
    class="theme-pattern"
    :class="`theme-pattern-${variant}`"
    viewBox="0 0 1200 800"
    preserveAspectRatio="xMidYMid slice"
    aria-hidden="true"
    focusable="false"
  >
    <defs>
      <!-- ============ ZELDA: Zonai / Sheikah organic concentric swirls ============ -->
      <pattern :id="`${uid}-zelda`" width="320" height="320" patternUnits="userSpaceOnUse">
        <g class="pat-stroke" stroke-width="1.5">
          <circle cx="160" cy="160" r="130" stroke-dasharray="58 18 30 14" />
          <circle cx="160" cy="160" r="106" stroke-dasharray="70 20 22 20" transform="rotate(24 160 160)" />
          <circle cx="160" cy="160" r="82" stroke-dasharray="40 14 60 14" transform="rotate(-16 160 160)" />
          <circle cx="160" cy="160" r="55" stroke-opacity=".8" />
          <path d="M160 160 C160 114 196 78 242 78 C276 78 300 102 300 132" stroke-width="2.2" stroke-linecap="round" />
          <path d="M160 160 C160 206 124 242 78 242 C44 242 20 218 20 188" stroke-width="2.2" stroke-linecap="round" />
          <path d="M160 160 C206 160 242 124 242 78 C242 44 218 20 188 20" stroke-width="2.2" stroke-linecap="round" />
          <path d="M160 160 C114 160 78 196 78 242 C78 276 102 300 132 300" stroke-width="2.2" stroke-linecap="round" />
          <path d="M160 126 L194 160 L160 194 L126 160 Z" stroke-width="1.8" />
          <circle cx="160" cy="160" r="7" class="pat-fill" fill-opacity=".55" />
          <path d="M160 30 l8 10 -8 10 -8 -10 z" class="pat-fill" fill-opacity=".6" />
          <path d="M160 270 l8 10 -8 10 -8 -10 z" class="pat-fill" fill-opacity=".6" />
          <path d="M30 160 l10 -8 10 8 -10 8 z" class="pat-fill" fill-opacity=".6" />
          <path d="M270 160 l10 -8 10 8 -10 8 z" class="pat-fill" fill-opacity=".6" />
          <!-- corner arcs so motifs interlock across tiles -->
          <circle cx="0" cy="0" r="60" stroke-dasharray="46 12 26 12" />
          <circle cx="320" cy="0" r="60" stroke-dasharray="46 12 26 12" transform="rotate(90 320 0)" />
          <circle cx="0" cy="320" r="60" stroke-dasharray="46 12 26 12" transform="rotate(-90 0 320)" />
          <circle cx="320" cy="320" r="60" stroke-dasharray="46 12 26 12" transform="rotate(180 320 320)" />
          <path d="M0 0 C36 4 62 26 70 58 M320 0 C284 4 258 26 250 58 M0 320 C36 316 62 294 70 262 M320 320 C284 316 258 294 250 262" stroke-width="2" stroke-linecap="round" />
        </g>
      </pattern>

      <!-- ============ SPLATOON: halftone dots + ink splats ============ -->
      <pattern :id="`${uid}-splat-dots`" width="18" height="18" patternUnits="userSpaceOnUse" patternTransform="rotate(18)">
        <circle cx="4" cy="4" r="2.2" class="pat-fill" fill-opacity=".5" />
        <circle cx="13" cy="13" r="1.4" class="pat-fill" fill-opacity=".38" />
      </pattern>
      <pattern :id="`${uid}-splatoon`" width="300" height="300" patternUnits="userSpaceOnUse">
        <rect width="300" height="300" :fill="`url(#${uid}-splat-dots)`" />
        <g class="pat-fill" fill-opacity=".82">
          <path d="M62 40 C84 18 122 20 132 44 C152 36 172 54 164 76 C190 82 190 114 166 124 C180 150 156 174 130 164 C120 192 80 194 66 170 C40 182 16 158 26 132 C2 120 6 86 32 78 C26 54 42 38 62 40 Z" />
          <path d="M190 152 C206 134 232 136 242 154 C260 154 270 174 258 190 C262 210 242 226 224 216 C208 234 180 228 178 208 C160 200 158 176 174 166 C168 152 178 144 190 152 Z" />
          <circle cx="248" cy="70" r="13" />
          <circle cx="270" cy="98" r="6" />
          <circle cx="224" cy="46" r="5" />
          <circle cx="102" cy="214" r="10" />
          <circle cx="126" cy="238" r="4.5" />
          <circle cx="44" cy="238" r="6" />
          <circle cx="268" cy="262" r="14" />
        </g>
        <g class="pat-stroke" stroke-width="3" stroke-linecap="round" stroke-opacity=".55">
          <path d="M28 274 C60 266 82 282 108 274" />
          <path d="M206 116 C230 110 246 122 268 114" />
          <path d="M110 132 C132 126 146 136 164 130" />
        </g>
      </pattern>

      <!-- ============ ACNH: leaf veins + warm woven diagonal lattice ============ -->
      <pattern :id="`${uid}-acnh-weave`" width="26" height="26" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <path d="M0 0V26 M13 0V26" class="pat-stroke" stroke-width="1.1" stroke-opacity=".42" />
        <path d="M0 0H26 M0 13H26" class="pat-stroke" stroke-width="1.1" stroke-opacity=".26" />
      </pattern>
      <g :id="`${uid}-acnh-leaf`">
        <g class="pat-stroke" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
          <path d="M0 0 C24 -30 72 -32 102 0 C72 32 24 30 0 0 Z" />
          <path d="M7 0 H92" />
          <path d="M26 0 C34 -12 46 -14 56 0 M50 0 C60 -10 72 -9 82 0 M26 0 C34 12 46 14 56 0 M50 0 C60 10 72 9 82 0" stroke-opacity=".75" />
        </g>
      </g>
      <pattern :id="`${uid}-acnh`" width="280" height="280" patternUnits="userSpaceOnUse">
        <rect width="280" height="280" :fill="`url(#${uid}-acnh-weave)`" />
        <use :href="`#${uid}-acnh-leaf`" transform="translate(46 64) rotate(-24)" />
        <use :href="`#${uid}-acnh-leaf`" transform="translate(168 168) rotate(156) scale(1.18)" />
        <use :href="`#${uid}-acnh-leaf`" transform="translate(242 58) rotate(38) scale(.62)" />
        <use :href="`#${uid}-acnh-leaf`" transform="translate(34 234) rotate(-68) scale(.68)" />
        <use :href="`#${uid}-acnh-leaf`" transform="translate(200 256) rotate(-12) scale(.55)" />
      </pattern>

      <!-- ============ MARIO: diagonal pop stripes + dashed rings / stars / bricks ============ -->
      <pattern :id="`${uid}-mario-stripes`" width="34" height="34" patternUnits="userSpaceOnUse" patternTransform="rotate(-32)">
        <rect width="16" height="34" class="pat-fill" fill-opacity=".55" />
      </pattern>
      <pattern :id="`${uid}-mario`" width="280" height="280" patternUnits="userSpaceOnUse">
        <rect width="280" height="280" :fill="`url(#${uid}-mario-stripes)`" fill-opacity=".34" />
        <g class="pat-stroke" stroke-width="2">
          <circle cx="58" cy="60" r="36" stroke-dasharray="7 6" />
          <circle cx="214" cy="196" r="46" stroke-dasharray="9 7" />
          <circle cx="212" cy="52" r="21" stroke-dasharray="5 5" />
          <g stroke-opacity=".75">
            <rect x="20" y="154" width="68" height="27" rx="3" />
            <rect x="88" y="154" width="68" height="27" rx="3" />
            <rect x="54" y="181" width="68" height="27" rx="3" />
          </g>
          <g class="pat-fill" fill-opacity=".82">
            <path d="M146 92 l8 17 19 2 -14 13 4 19 -17 -10 -17 10 4 -19 -14 -13 19 -2 z" />
            <path d="M246 122 l6 12 13 1 -10 9 3 13 -12 -7 -12 7 3 -13 -10 -9 13 -1 z" />
            <path d="M38 246 l6 12 13 1 -10 9 3 13 -12 -7 -12 7 3 -13 -10 -9 13 -1 z" />
          </g>
        </g>
      </pattern>
    </defs>

    <rect class="pattern-layer pattern-layer-zelda" width="1200" height="800" :fill="`url(#${uid}-zelda)`" />
    <rect class="pattern-layer pattern-layer-splatoon" width="1200" height="800" :fill="`url(#${uid}-splatoon)`" />
    <rect class="pattern-layer pattern-layer-acnh" width="1200" height="800" :fill="`url(#${uid}-acnh)`" />
    <rect class="pattern-layer pattern-layer-mario" width="1200" height="800" :fill="`url(#${uid}-mario)`" />
  </svg>
</template>
