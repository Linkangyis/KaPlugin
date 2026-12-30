#define WIN32_LEAN_AND_MEAN
#include <stdint.h>
#include <windows.h>
#include <shobjidl.h>
#include <shlobj.h>
#include <memory>
#include <string>

// Keep the shell objects in the UI thread's apartment. No Go callback runs
// inside an IFileDialog event. Return a double-NUL terminated list of paths.
template <class T> struct ShellRef {
    T *value = nullptr;
    ~ShellRef() {
        if (value)
            value->Release();
    }
    T *operator->() const { return value; }
};
static HRESULT appendPath(IShellItem *item, std::wstring &out) {
    PWSTR path = nullptr;
    auto hr = item->GetDisplayName(SIGDN_FILESYSPATH, &path);
    if (SUCCEEDED(hr)) {
        out.append(path);
        out.push_back(0);
        CoTaskMemFree(path);
    }
    return hr;
}

extern "C" long kapPickPaths(uintptr_t owner, int mode, int multi, const wchar_t *title, const wchar_t *dir,
                             const wchar_t *name, const wchar_t *filter, wchar_t **paths, size_t *length) {
    ShellRef<IFileDialog> dialog;
    auto hr = CoCreateInstance(mode == 2 ? CLSID_FileSaveDialog : CLSID_FileOpenDialog, nullptr,
                               CLSCTX_INPROC_SERVER, IID_IFileDialog, (void **)&dialog.value);
    if (FAILED(hr))
        return hr;
    FILEOPENDIALOGOPTIONS flags{};
    if (FAILED(hr = dialog->GetOptions(&flags)))
        return hr;
    flags |= FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST | FOS_NOCHANGEDIR;
    if (mode == 1)
        flags |= FOS_PICKFOLDERS;
    if (mode == 2)
        flags |= FOS_OVERWRITEPROMPT | FOS_NOREADONLYRETURN;
    else
        flags |= FOS_FILEMUSTEXIST;
    if (multi)
        flags |= FOS_ALLOWMULTISELECT;
    if (FAILED(hr = dialog->SetOptions(flags)))
        return hr;
    if (FAILED(hr = dialog->SetTitle(title)))
        return hr;
    if (dir && *dir) {
        ShellRef<IShellItem> folder;
        hr = SHCreateItemFromParsingName(dir, nullptr, IID_IShellItem, (void **)&folder.value);
        if (FAILED(hr) || FAILED(hr = dialog->SetFolder(folder.value)))
            return hr;
    }
    if (mode != 1 && filter && *filter) {
        COMDLG_FILTERSPEC spec = {filter, filter + wcslen(filter) + 1};
        if (FAILED(hr = dialog->SetFileTypes(1, &spec)))
            return hr;
    }
    if (mode == 2) {
        if (FAILED(hr = dialog->SetFileName(name)))
            return hr;
        auto ext = wcsrchr(name, L'.');
        if (ext && FAILED(hr = dialog->SetDefaultExtension(ext + 1)))
            return hr;
    }
    hr = dialog->Show((HWND)owner);
    if (hr == HRESULT_FROM_WIN32(ERROR_CANCELLED))
        return S_FALSE;
    if (FAILED(hr))
        return hr;
    std::wstring result;
    if (multi) {
        ShellRef<IFileOpenDialog> open;
        ShellRef<IShellItemArray> items;
        DWORD count = 0;
        if (FAILED(hr = dialog->QueryInterface(IID_IFileOpenDialog, (void **)&open.value)) ||
            FAILED(hr = open->GetResults(&items.value)) || FAILED(hr = items->GetCount(&count)))
            return hr;
        for (DWORD i = 0; i < count; ++i) {
            ShellRef<IShellItem> item;
            if (FAILED(hr = items->GetItemAt(i, &item.value)) || FAILED(hr = appendPath(item.value, result)))
                return hr;
        }
    } else {
        ShellRef<IShellItem> item;
        if (FAILED(hr = dialog->GetResult(&item.value)) || FAILED(hr = appendPath(item.value, result)))
            return hr;
    }
    *length = result.size() + 1;
    *paths = (wchar_t *)CoTaskMemAlloc(*length * sizeof(wchar_t));
    if (!*paths)
        return E_OUTOFMEMORY;
    memcpy(*paths, result.c_str(), *length * sizeof(wchar_t));
    return S_OK;
}
extern "C" void kapFreePaths(wchar_t *paths) { CoTaskMemFree(paths); }
