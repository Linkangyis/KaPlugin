// The Go wrapper exposes the HWND but not NewWindowRequested. Use the C API
// and the WebView2 SDK shipped with the same pinned webview_go version.
// All controller operations are on the main WebView's STA, with no nested loop.
#define WIN32_LEAN_AND_MEAN
#include <stdint.h>
#include <windows.h>
#include "../../vendor-webview2/WebView2.h"
#include <memory>
#include <string>
#include <map>
#include <functional>

extern "C" {
void *webview_get_native_handle(void *, int);
uintptr_t kapCreatePanel(char *id);
void kapPanelReady(uintptr_t hwnd, int ready);
void kapPanelClosed(uintptr_t hwnd);
}

namespace {
template <class T> using Ref = std::shared_ptr<T>;
template <class T> Ref<T> own(T *p) {
    return Ref<T>(p, [](T *v) {
        if (v)
            v->Release();
    });
}
template <class T> Ref<T> retain(T *p) {
    if (p)
        p->AddRef();
    return own(p);
}

template <class I, class A, class B> struct Callback final : I {
    LONG count = 1;
    IID iid;
    std::function<void(A, B)> call;
    Callback(REFIID id, std::function<void(A, B)> fn) : iid(id), call(std::move(fn)) {}
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID id, void **out) override {
        if (!out)
            return E_POINTER;
        *out = nullptr;
        if (id != IID_IUnknown && id != iid)
            return E_NOINTERFACE;
        *out = static_cast<I *>(this);
        AddRef();
        return S_OK;
    }
    ULONG STDMETHODCALLTYPE AddRef() override { return InterlockedIncrement(&count); }
    ULONG STDMETHODCALLTYPE Release() override {
        auto n = InterlockedDecrement(&count);
        if (!n)
            delete this;
        return n;
    }
    HRESULT STDMETHODCALLTYPE Invoke(A a, B b) override {
        call(a, b);
        return S_OK;
    }
};
using Opening = Callback<ICoreWebView2NewWindowRequestedEventHandler, ICoreWebView2 *,
                         ICoreWebView2NewWindowRequestedEventArgs *>;
using Created =
    Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler, HRESULT, ICoreWebView2Controller *>;
using Closed = Callback<ICoreWebView2WindowCloseRequestedEventHandler, ICoreWebView2 *, IUnknown *>;
using Navigate = Callback<ICoreWebView2NavigationStartingEventHandler, ICoreWebView2 *,
                          ICoreWebView2NavigationStartingEventArgs *>;

struct Panel {
    Ref<ICoreWebView2Controller> controller;
    Ref<ICoreWebView2> web;
    ~Panel() {
        if (controller)
            controller->Close();
    }
};
std::map<uintptr_t, Ref<Panel>> panels;
Ref<ICoreWebView2> primary;
EventRegistrationToken openingToken{};

std::wstring readText(LPWSTR p) {
    std::wstring result = p ? p : L"";
    CoTaskMemFree(p);
    return result;
}
bool attach(uintptr_t hwnd, Panel &panel, ICoreWebView2Controller *ctrl,
            ICoreWebView2NewWindowRequestedEventArgs *args) {
    panel.controller = retain(ctrl);
    ICoreWebView2 *web = nullptr;
    if (FAILED(ctrl->get_CoreWebView2(&web)) || !web)
        return false;
    panel.web = own(web);
    ICoreWebView2Settings *settings = nullptr;
    if (SUCCEEDED(web->get_Settings(&settings)) && settings) {
        settings->put_AreDevToolsEnabled(FALSE);
        settings->put_IsStatusBarEnabled(FALSE);
        settings->Release();
    }
    EventRegistrationToken token{};
    auto close = own(new Closed(IID_ICoreWebView2WindowCloseRequestedEventHandler,
                                [hwnd](ICoreWebView2 *, IUnknown *) { kapPanelClosed(hwnd); }));
    auto nav =
        own(new Navigate(IID_ICoreWebView2NavigationStartingEventHandler,
                         [](ICoreWebView2 *, ICoreWebView2NavigationStartingEventArgs *event) {
                             LPWSTR uri = nullptr;
                             event->get_Uri(&uri);
                             auto value = readText(uri);
                             if (value != L"about:blank" && value.compare(0, 16, L"about:blank#kap-") != 0)
                                 event->put_Cancel(TRUE);
                         }));
    auto block = own(new Opening(
        IID_ICoreWebView2NewWindowRequestedEventHandler,
        [](ICoreWebView2 *, ICoreWebView2NewWindowRequestedEventArgs *event) { event->put_Handled(TRUE); }));
    return SUCCEEDED(web->add_WindowCloseRequested(close.get(), &token)) &&
           SUCCEEDED(web->add_NavigationStarting(nav.get(), &token)) &&
           SUCCEEDED(web->add_NewWindowRequested(block.get(), &token)) && SUCCEEDED(args->put_NewWindow(web));
}
void openPanel(ICoreWebView2Environment *env, ICoreWebView2NewWindowRequestedEventArgs *args) {
    LPWSTR uri = nullptr;
    args->get_Uri(&uri);
    auto url = readText(uri);
    if (url.compare(0, 16, L"about:blank#kap-") != 0)
        return;
    args->put_Handled(TRUE);
    auto name = url.substr(12);
    if (name.size() != 40 || name.compare(0, 4, L"kap-") != 0 ||
        name.find_first_not_of(L"0123456789abcdef-", 4) != std::wstring::npos)
        return;
    std::string id(name.begin(), name.end());
    uintptr_t hwnd = kapCreatePanel(&id[0]);
    if (!hwnd)
        return;
    ICoreWebView2Deferral *deferral = nullptr;
    if (FAILED(args->GetDeferral(&deferral)) || !deferral) {
        kapPanelReady(hwnd, 0);
        return;
    }
    auto wait = own(deferral);
    auto entry = panels[hwnd] = std::make_shared<Panel>();
    auto done = own(new Created(
        IID_ICoreWebView2CreateCoreWebView2ControllerCompletedHandler,
        [hwnd, entry, wait, request = retain(args)](HRESULT result, ICoreWebView2Controller *ctrl) {
            auto current = panels.find(hwnd);
            bool live = current != panels.end() && current->second == entry;
            bool ok = live && SUCCEEDED(result) && ctrl && attach(hwnd, *entry, ctrl, request.get());
            wait->Complete();
            if (live)
                kapPanelReady(hwnd, ok);
        }));
    if (FAILED(env->CreateCoreWebView2Controller((HWND)hwnd, done.get()))) {
        wait->Complete();
        kapPanelReady(hwnd, 0);
    }
}
} // namespace

// The embedded webview_go backend stores its webview_t on the widget,
// not the application's top-level HWND. Use the pinned C API to verify it.
static ICoreWebView2Controller *mainController(HWND widget) {
    auto w = (void *)GetWindowLongPtrW(widget, GWLP_USERDATA);
    if (!w || webview_get_native_handle(w, 1) != widget)
        return nullptr;
    return static_cast<ICoreWebView2Controller *>(webview_get_native_handle(w, 2));
}
extern "C" uintptr_t kapMainWidget(uintptr_t owner) {
    auto widget = FindWindowExW((HWND)owner, nullptr, L"webview_widget", nullptr);
    if (!widget || !mainController(widget))
        return 0;
    return (uintptr_t)widget;
}
extern "C" void kapMainEvent(uintptr_t handle, int event) {
    HWND widget = (HWND)handle;
    auto controller = mainController(widget);
    if (!controller)
        return;
    HWND owner = GetParent(widget);
    switch (event) {
    case WM_SIZE: {
        RECT client{};
        bool visible = !IsIconic(owner);
        if (visible && GetClientRect(owner, &client))
            MoveWindow(widget, 0, 0, client.right, client.bottom, TRUE);
        controller->put_IsVisible(visible);
        break;
    }
    case WM_MOVE:
        controller->NotifyParentWindowPositionChanged();
        break;
    case WM_SETFOCUS:
        controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
        break;
    }
}
extern "C" int kapListenPanels(uintptr_t owner) {
    auto widget = kapMainWidget(owner);
    if (!widget)
        return 0;
    auto ctrl = mainController((HWND)widget);
    ICoreWebView2 *base = nullptr;
    if (!ctrl || FAILED(ctrl->get_CoreWebView2(&base)) || !base)
        return 0;
    auto web = own(base);
    ICoreWebView2_2 *v2 = nullptr;
    if (FAILED(web->QueryInterface(IID_ICoreWebView2_2, (void **)&v2)))
        return 0;
    ICoreWebView2Environment *env = nullptr;
    auto result = v2->get_Environment(&env);
    v2->Release();
    if (FAILED(result) || !env)
        return 0;
    auto opening = own(new Opening(
        IID_ICoreWebView2NewWindowRequestedEventHandler,
        [environment = own(env)](ICoreWebView2 *, ICoreWebView2NewWindowRequestedEventArgs *args) {
            openPanel(environment.get(), args);
        }));
    if (FAILED(web->add_NewWindowRequested(opening.get(), &openingToken)))
        return 0;
    primary = web;
    return 1;
}
extern "C" void kapStopPanels() {
    if (primary)
        primary->remove_NewWindowRequested(openingToken);
    primary.reset();
    panels.clear();
}
extern "C" void kapDisposePanel(uintptr_t hwnd) {
    // Detach before Close() can synchronously deliver controller events.
    auto it = panels.find(hwnd);
    if (it == panels.end())
        return;
    auto hold = std::move(it->second);
    panels.erase(it);
}
// Both windows start hidden. Only the application can show them, after
// applying the custom nonclient layout and installing the close handler.
extern "C" void *kapNewFrame(uintptr_t owner, uint32_t style) {
    const auto app = GetModuleHandleW(nullptr);
    const auto name = owner ? L"KaPluginEditor.Panel" : L"KaPluginEditor.Main";
    WNDCLASSW wc{};
    wc.hInstance = app;
    wc.lpszClassName = name;
    wc.lpfnWndProc = DefWindowProcW;
    wc.hCursor = LoadCursorW(nullptr, MAKEINTRESOURCEW(32512));
    wc.hbrBackground = (HBRUSH)GetStockObject(DKGRAY_BRUSH);
    if (!RegisterClassW(&wc) && GetLastError() != ERROR_CLASS_ALREADY_EXISTS)
        return nullptr;
    // WS_POPUP + owner keeps the panel above the editor without making
    // it topmost over unrelated programs. The panel remains independently movable.
    return CreateWindowExW(0, name, L"", style, 0, 0, 500, 400, (HWND)owner, nullptr, app, nullptr);
}
extern "C" void kapPanelEvent(uintptr_t hwnd, int event) {
    auto it = panels.find(hwnd);
    if (it == panels.end() || !it->second->controller)
        return;
    auto controller = it->second->controller;
    RECT bounds{};
    switch (event) {
    case WM_SIZE:
        if (GetClientRect((HWND)hwnd, &bounds))
            controller->put_Bounds(bounds);
        controller->put_IsVisible(!IsIconic((HWND)hwnd));
        break;
    case WM_MOVE:
        controller->NotifyParentWindowPositionChanged();
        break;
    case WM_SETFOCUS:
        controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
        break;
    }
}
