/**
 * M5 spike: an in-process rendering API around LVGL for the browser (and Node).
 *
 * The native render program is one process per render. This file keeps one
 * module instance alive and renders many pages through it: stage the
 * components, fonts and images a page needs, then call render_page(). Fonts and
 * images are passed as memory buffers, so no file system is involved.
 *
 * LVGL is initialised once per instance and never torn down: in v9.4.0
 * lv_deinit() resets the heap but leaves the XML widget registry (a static
 * linked list in that heap) pointing into it, so the next lv_init() loops
 * forever. Each render instead unregisters the previous page, deletes the
 * screens it made, and registers the new XML.
 */
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <emscripten.h>
#include "lvgl.h"
#include "src/font/lv_binfont_loader.h"

#define MAX_RES 4096
#define MAX_STAGED 64
#define NAME_SIZE 96

typedef struct {
    char name[NAME_SIZE];
    uint8_t * data;       /* fonts and images: a copy of the bytes, kept for the life of the instance */
    uint32_t size;
    lv_image_dsc_t image; /* images: the descriptor LVGL reads */
} asset_t;

static asset_t assets[MAX_STAGED];
static int asset_count;
static char registered_pages[MAX_STAGED][NAME_SIZE];   /* components and the last page, for unregistering */
static int registered_count;

static uint8_t * framebuffer;   /* LVGL's ARGB8888 (B,G,R,A in memory) */
static uint8_t * rgba;          /* the same picture as RGBA, for a canvas ImageData */
static size_t pixel_bytes;
static int width, height;
static lv_display_t * display;
static char error_text[512];
static char * boxes_text;
static int out_of_memory;

static void flush_cb(lv_display_t * disp, const lv_area_t * area, uint8_t * px_map)
{
    LV_UNUSED(area);
    LV_UNUSED(px_map);
    lv_display_flush_ready(disp);
}

static void log_cb(lv_log_level_t level, const char * buf)
{
    if(level >= LV_LOG_LEVEL_ERROR) snprintf(error_text, sizeof(error_text), "%s", buf);
    if(strstr(buf, "couldn't allocate memory") != NULL) out_of_memory = 1;
}

/* Referenced by LV_ASSERT_HANDLER in lv_conf.h. An assert cannot be recovered
 * from (LVGL is left half built), so this stops the module; the host must
 * create a fresh instance. */
void harness_assert_failed(void)
{
    fprintf(stderr, "LVGL assertion failed: %s\n", error_text[0] ? error_text : "no details logged");
    abort();
}

static int fail(const char * message)
{
    snprintf(error_text, sizeof(error_text), "%s", message);
    return 1;
}

/** Create LVGL and the display on first use; resize the display when the size changes. */
static int ensure_display(int w, int h)
{
    if(w < 1 || h < 1 || w > MAX_RES || h > MAX_RES) return fail("the size must be between 1 and 4096 in each direction");
    if(display != NULL && w == width && h == height) return 0;

    const size_t bytes = (size_t)w * (size_t)h * 4;
    uint8_t * new_framebuffer = calloc(1, bytes);
    uint8_t * new_rgba = malloc(bytes);
    if(new_framebuffer == NULL || new_rgba == NULL) {
        free(new_framebuffer);
        free(new_rgba);
        return fail("cannot allocate the framebuffer");
    }

    if(display == NULL) {
        lv_log_register_print_cb(log_cb);
        lv_init();   /* also runs lv_xml_init() */
        display = lv_display_create(w, h);
        lv_display_set_flush_cb(display, flush_cb);
        static const struct { const char * name; const lv_font_t * font; } builtin[] = {
            {"montserrat_10", &lv_font_montserrat_10}, {"montserrat_12", &lv_font_montserrat_12},
            {"montserrat_14", &lv_font_montserrat_14}, {"montserrat_16", &lv_font_montserrat_16},
            {"montserrat_18", &lv_font_montserrat_18}, {"montserrat_20", &lv_font_montserrat_20},
            {"montserrat_22", &lv_font_montserrat_22}, {"montserrat_24", &lv_font_montserrat_24},
            {"montserrat_28", &lv_font_montserrat_28}, {"montserrat_32", &lv_font_montserrat_32},
            {"montserrat_36", &lv_font_montserrat_36}, {"montserrat_40", &lv_font_montserrat_40},
            {"montserrat_48", &lv_font_montserrat_48},
        };
        for(size_t i = 0; i < sizeof(builtin) / sizeof(builtin[0]); i++) lv_xml_register_font(NULL, builtin[i].name, builtin[i].font);
    }
    else {
        lv_display_set_resolution(display, w, h);
    }
    lv_display_set_buffers(display, new_framebuffer, NULL, (uint32_t)bytes, LV_DISPLAY_RENDER_MODE_DIRECT);
    free(framebuffer);
    free(rgba);
    framebuffer = new_framebuffer;
    rgba = new_rgba;
    pixel_bytes = bytes;
    width = w;
    height = h;
    return 0;
}

static void remember_registered(const char * name)
{
    for(int i = 0; i < registered_count; i++) if(strcmp(registered_pages[i], name) == 0) return;
    if(registered_count < MAX_STAGED) snprintf(registered_pages[registered_count++], NAME_SIZE, "%s", name);
}

/** Register `xml` as component `name`, replacing an earlier one of that name. */
static int register_component(const char * name, const char * xml)
{
    if(strlen(name) >= NAME_SIZE) return fail("a name that is too long");
    if(lv_xml_component_get_scope(name) != NULL) lv_xml_component_unregister(name);
    if(lv_xml_register_component_from_data(name, xml) != LV_RESULT_OK) {
        char message[NAME_SIZE + 48];
        snprintf(message, sizeof(message), "failed to register XML component `%s`", name);
        return fail(message);
    }
    remember_registered(name);
    return 0;
}

EMSCRIPTEN_KEEPALIVE int stage_component(const char * name, const char * xml)
{
    error_text[0] = '\0';
    if(ensure_display(320, 240) != 0 && display == NULL) return 1;
    return register_component(name, xml);
}

static asset_t * new_asset(const char * name, const uint8_t * bytes, uint32_t size)
{
    if(asset_count >= MAX_STAGED || strlen(name) >= NAME_SIZE) { fail("too many assets, or a name that is too long"); return NULL; }
    asset_t * slot = &assets[asset_count];
    memset(slot, 0, sizeof(*slot));
    slot->data = malloc(size);
    if(slot->data == NULL) { fail("out of memory staging an asset"); return NULL; }
    memcpy(slot->data, bytes, size);
    slot->size = size;
    snprintf(slot->name, NAME_SIZE, "%s", name);
    asset_count++;
    return slot;
}

/** Register a font from memory. A font is registered once per instance; a new version of it needs a new instance. */
EMSCRIPTEN_KEEPALIVE int stage_font(const char * name, const uint8_t * bytes, uint32_t size)
{
    error_text[0] = '\0';
    if(ensure_display(320, 240) != 0 && display == NULL) return 1;
    asset_t * slot = new_asset(name, bytes, size);
    if(slot == NULL) return 1;
    lv_font_t * font = lv_binfont_create_from_buffer(slot->data, slot->size);
    if(font == NULL) { char m[NAME_SIZE + 40]; snprintf(m, sizeof(m), "cannot load font `%s` from memory", name); return fail(m); }
    lv_xml_register_font(NULL, name, font);
    return 0;
}

/** Register an encoded image (PNG) from memory, once per instance. */
EMSCRIPTEN_KEEPALIVE int stage_image(const char * name, const uint8_t * bytes, uint32_t size)
{
    error_text[0] = '\0';
    if(ensure_display(320, 240) != 0 && display == NULL) return 1;
    asset_t * slot = new_asset(name, bytes, size);
    if(slot == NULL) return 1;
    lv_image_dsc_t * dsc = &slot->image;
    dsc->header.magic = LV_IMAGE_HEADER_MAGIC;
    dsc->header.cf = LV_COLOR_FORMAT_RAW;   /* encoded bytes: a decoder reads them on demand */
    dsc->data = slot->data;
    dsc->data_size = slot->size;
    lv_xml_register_image(NULL, name, dsc);
    return 0;
}

static bool is_screen_root(const char * xml)
{
    for(const char * p = xml; *p; p++) {
        if(*p != '<') continue;
        if(p[1] == '?' || p[1] == '!') continue;
        return strncmp(p + 1, "screen", 6) == 0 && (p[7] == '>' || p[7] == ' ' || p[7] == '\n');
    }
    return false;
}

static void write_json_string(FILE * f, const char * s)
{
    fputc('"', f);
    for(const unsigned char * p = (const unsigned char *)s; *p; p++) {
        if(*p == '"' || *p == '\\') { fputc('\\', f); fputc(*p, f); }
        else if(*p < 0x20) fprintf(f, "\\u%04x", *p);
        else fputc(*p, f);
    }
    fputc('"', f);
}

static void boxes_walk(FILE * f, lv_obj_t * obj, int depth, bool * first)
{
    const char * name = lv_obj_get_name(obj);
    if(name && name[0] != '\0') {
        lv_area_t a;
        lv_obj_get_coords(obj, &a);
        if(!*first) fputs(",", f);
        *first = false;
        fputs("{\"name\":", f);
        write_json_string(f, name);
        fprintf(f, ",\"x\":%d,\"y\":%d,\"width\":%d,\"height\":%d,\"depth\":%d,\"hidden\":%s}",
                (int)a.x1, (int)a.y1, (int)lv_area_get_width(&a), (int)lv_area_get_height(&a), depth,
                lv_obj_has_flag(obj, LV_OBJ_FLAG_HIDDEN) ? "true" : "false");
    }
    uint32_t count = lv_obj_get_child_count(obj);
    for(uint32_t i = 0; i < count; i++) boxes_walk(f, lv_obj_get_child(obj, i), depth + 1, first);
}

static void collect_boxes(void)
{
    free(boxes_text);
    boxes_text = NULL;
    size_t size = 0;
    FILE * f = open_memstream(&boxes_text, &size);
    if(f == NULL) return;
    lv_obj_t * screen = lv_screen_active();
    lv_obj_update_layout(screen);
    fprintf(f, "{\"width\":%d,\"height\":%d,\"boxes\":[", width, height);
    bool first = true;
    boxes_walk(f, screen, 0, &first);
    fputs("]}", f);
    fclose(f);
}

static void settle(void)
{
    for(int i = 0; i < 30; i++) {
        lv_tick_inc(16);
        lv_timer_handler();
    }
}

static lv_obj_t * find_by_name(lv_obj_t * parent, const char * name)
{
    uint32_t count = lv_obj_get_child_count(parent);
    for(uint32_t i = 0; i < count; i++) {
        lv_obj_t * child = lv_obj_get_child(parent, i);
        const char * child_name = lv_obj_get_name(child);
        if(child_name && strcmp(child_name, name) == 0) return child;
        lv_obj_t * found = find_by_name(child, name);
        if(found) return found;
    }
    return NULL;
}

/** Put a blank screen in place and delete every screen the last render made. */
static void reset_screens(void)
{
    lv_obj_t * blank = lv_obj_create(NULL);
    lv_obj_t * previous = lv_screen_active();
    lv_screen_load(blank);
    /* A page that navigates (screen_create_event) leaves its screens behind; delete every screen but the blank one. */
    lv_obj_t * screen;
    while((screen = lv_display_get_screen_prev(display)) != NULL && screen != blank) lv_obj_delete(screen);
    if(previous != NULL && previous != blank && lv_obj_is_valid(previous)) lv_obj_delete(previous);
}

/**
 * Render one page. `click_name` may be NULL or empty. Returns 0 on success; on
 * failure returns 1 and last_error() says why. Staged components, fonts and
 * images are kept, so a re-render after an edit only passes the new page XML.
 */
EMSCRIPTEN_KEEPALIVE int render_page(const char * page_name, const char * xml, int w, int h, const char * click_name)
{
    error_text[0] = '\0';
    out_of_memory = 0;
    if(ensure_display(w, h) != 0) return 1;

    int status = register_component(page_name, xml);
    lv_obj_t * page = NULL;
    if(status == 0) {
        if(is_screen_root(xml)) {
            page = lv_xml_create(NULL, page_name, NULL);
            if(page) lv_screen_load(page);
        }
        else {
            page = lv_xml_create(lv_screen_active(), page_name, NULL);
            if(page) lv_obj_set_pos(page, 0, 0);
        }
        if(page == NULL) status = fail("failed to instantiate the page");
    }

    if(status == 0) {
        memset(framebuffer, 0, pixel_bytes);
        lv_obj_invalidate(lv_screen_active());
        settle();
        if(click_name != NULL && click_name[0] != '\0') {
            lv_obj_t * target = find_by_name(lv_screen_active(), click_name);
            if(target == NULL) status = fail("no widget with that name to click");
            else { lv_obj_send_event(target, LV_EVENT_CLICKED, NULL); settle(); }
        }
    }
    if(status == 0) {
        collect_boxes();
        for(size_t i = 0; i < pixel_bytes; i += 4) {   /* B,G,R,A -> R,G,B,A */
            rgba[i] = framebuffer[i + 2];
            rgba[i + 1] = framebuffer[i + 1];
            rgba[i + 2] = framebuffer[i];
            rgba[i + 3] = 255;
        }
    }
    if(out_of_memory && status == 0) status = fail("LVGL ran out of memory; raise LV_MEM_SIZE");

    if(page != NULL && !is_screen_root(xml)) lv_obj_delete(page);
    else reset_screens();
    if(lv_xml_component_get_scope(page_name) != NULL) lv_xml_component_unregister(page_name);
    return status;
}

/** Bytes of LVGL's heap in use; a render must not grow it, or a long session would run out. */
EMSCRIPTEN_KEEPALIVE int heap_used(void)
{
    lv_mem_monitor_t monitor;
    lv_mem_monitor(&monitor);
    return (int)(monitor.total_size - monitor.free_size);
}

EMSCRIPTEN_KEEPALIVE const uint8_t * pixels(void) { return rgba; }
EMSCRIPTEN_KEEPALIVE const char * boxes_json(void) { return boxes_text ? boxes_text : ""; }
EMSCRIPTEN_KEEPALIVE const char * last_error(void) { return error_text; }
