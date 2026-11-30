cmake_minimum_required(VERSION 3.13)
project(spike_render_wasm C)

# The M5 spike: LVGL for WebAssembly. Run through `emcmake cmake`.
# Override the LVGL checkout (v9.4.0) with -DLVGL_DIR=/path/to/lvgl.
set(LVGL_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../render/lvgl" CACHE PATH "LVGL source directory (v9.4.0)")
set(RENDER_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../render")

# lv_conf.h here is the render program's, plus a PNG decoder.
set(LV_BUILD_CONF_PATH "${CMAKE_CURRENT_SOURCE_DIR}/lv_conf.h" CACHE PATH "" FORCE)
set(CONFIG_LV_BUILD_DEMOS OFF CACHE BOOL "" FORCE)
set(CONFIG_LV_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)

add_subdirectory(${LVGL_DIR} lvgl)

# 1. The unchanged render program (../render/main.c) under Node, taking the same
#    arguments as the native one. Used to compare pixels (compare.mjs).
add_executable(render_wasm ${RENDER_DIR}/main.c)
target_link_libraries(render_wasm PRIVATE lvgl m)
set_target_properties(render_wasm PROPERTIES OUTPUT_NAME render SUFFIX ".js")
target_link_options(render_wasm PRIVATE
  -sENVIRONMENT=node -sNODERAWFS=1 -sALLOW_MEMORY_GROWTH=1 -sEXIT_RUNTIME=1 -sSTACK_SIZE=1048576)

# 2. The in-process API (api.c): one instance renders many pages, from memory,
#    in the browser and in Node.
add_executable(lvgl_preview api.c)
target_link_libraries(lvgl_preview PRIVATE lvgl m)
set_target_properties(lvgl_preview PROPERTIES SUFFIX ".js")
target_link_options(lvgl_preview PRIVATE
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createLvglPreview -sENVIRONMENT=web,node
  -sALLOW_MEMORY_GROWTH=1 -sSTACK_SIZE=1048576 -sFILESYSTEM=0
  -sEXPORTED_RUNTIME_METHODS=cwrap,UTF8ToString,stringToNewUTF8,HEAPU8
  -sEXPORTED_FUNCTIONS=_malloc,_free)
