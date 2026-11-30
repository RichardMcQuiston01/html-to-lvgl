/**
 * The wasm spike's LVGL configuration: exactly the render program's
 * (../render/lv_conf.h), plus a PNG decoder and the in-memory file system, so an image and a font can be shown from
 * memory. Nothing else differs, so a pixel difference is the toolchain's.
 */
#ifndef LV_CONF_WASM_H
#define LV_CONF_WASM_H

#include "../render/lv_conf.h"

#define LV_USE_LODEPNG 1
#define LV_USE_FS_MEMFS 1   /* lv_binfont_create_from_buffer(): a font from memory */
#define LV_FS_MEMFS_LETTER 'M'

#endif /* LV_CONF_WASM_H */
