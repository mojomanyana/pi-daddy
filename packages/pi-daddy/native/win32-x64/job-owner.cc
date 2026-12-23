// Supervises only the command it creates. No external job names, process IDs or control handles.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#define _WIN32_WINNT 0x0A00
#include <windows.h>
#include <cstdio>
#include <cwchar>
#include <string>
#include <vector>

namespace {
struct Handle {
    HANDLE value = nullptr;
    explicit Handle(HANDLE initial = nullptr) : value(initial) {}
    Handle(const Handle&) = delete;
    Handle& operator=(const Handle&) = delete;
    ~Handle() { if (value && value != INVALID_HANDLE_VALUE) CloseHandle(value); }
};
struct Attributes {
    std::vector<unsigned char> bytes;
    LPPROC_THREAD_ATTRIBUTE_LIST list = nullptr;
    bool init() {
        SIZE_T size = 0;
        InitializeProcThreadAttributeList(nullptr, 2, 0, &size);
        if (!size) return false;
        bytes.resize(size);
        auto p = reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(bytes.data());
        if (!InitializeProcThreadAttributeList(p, 2, 0, &size)) return false;
        list = p;
        return true;
    }
    ~Attributes() { if (list) DeleteProcThreadAttributeList(list); }
};
// Windows argv quoting. No shell and no command evaluation.
std::wstring quote(const wchar_t* value) {
    std::wstring out = L"\"";
    size_t slashes = 0;
    for (auto p = value; *p; ++p) {
        if (*p == L'\\') { ++slashes; continue; }
        if (*p == L'"') out.append(slashes + 1, L'\\');
        out.append(slashes, L'\\');
        out.push_back(*p);
        slashes = 0;
    }
    out.append(slashes * 2, L'\\');
    out.push_back(L'"');
    return out;
}
bool empty(HANDLE job) {
    JOBOBJECT_BASIC_ACCOUNTING_INFORMATION info{};
    return QueryInformationJobObject(job, JobObjectBasicAccountingInformation, &info, sizeof(info), nullptr)
           && info.ActiveProcesses == 0;
}
bool drained(HANDLE job, DWORD ms) {
    const ULONGLONG deadline = GetTickCount64() + ms;
    while (!empty(job)) {
        if (GetTickCount64() >= deadline) return false;
        Sleep(10);
    }
    return true;
}
constexpr int base = 0x1960000;
constexpr int refused = base + 0x200;
constexpr int unknown = base + 0x201;
constexpr int cancelled = base + 0x101;
constexpr int abnormal = base + 0x102;
constexpr int residual = base + 0x103;
int stop(HANDLE job, int result) {
    if (!empty(job) && !TerminateJobObject(job, ERROR_CANCELLED)) return unknown;
    return drained(job, 4000) ? result : unknown;
}
bool copyOutput(DWORD which, Handle& target) {
    return DuplicateHandle(GetCurrentProcess(), GetStdHandle(which), GetCurrentProcess(),
                           &target.value, 0, TRUE, DUPLICATE_SAME_ACCESS) != FALSE;
}
int supervise(int argc, wchar_t** argv) {
    if (argc < 2 || wcslen(argv[1]) < 4 || argv[1][1] != L':' || argv[1][2] != L'\\') return refused;
    std::wstring line;
    for (int i = 1; i < argc; ++i) {
        if (i != 1) line.push_back(L' ');
        line += quote(argv[i]);
    }
    if (line.size() >= 32767) return refused;
    Handle job(CreateJobObjectW(nullptr, nullptr));
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    if (!job.value || !SetInformationJobObject(job.value, JobObjectExtendedLimitInformation, &limits, sizeof(limits)))
        return refused;
    const auto control = GetStdHandle(STD_INPUT_HANDLE);
    if (GetFileType(control) != FILE_TYPE_PIPE) return refused;
    SECURITY_ATTRIBUTES inherit{sizeof(SECURITY_ATTRIBUTES), nullptr, TRUE};
    Handle input(CreateFileW(L"NUL", GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE, &inherit, OPEN_EXISTING, 0, nullptr));
    Handle output, errors;
    if (input.value == INVALID_HANDLE_VALUE || !copyOutput(STD_OUTPUT_HANDLE, output) ||
        !copyOutput(STD_ERROR_HANDLE, errors)) return refused;
    HANDLE streams[]{input.value, output.value, errors.value};
    Attributes attrs;
    if (!attrs.init() || !UpdateProcThreadAttribute(attrs.list, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST,
            streams, sizeof(streams), nullptr, nullptr) ||
        !UpdateProcThreadAttribute(attrs.list, 0, PROC_THREAD_ATTRIBUTE_JOB_LIST, &job.value, sizeof(HANDLE), nullptr, nullptr))
        return refused;
    STARTUPINFOEXW startup{};
    startup.StartupInfo.cb = sizeof(startup);
    startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
    startup.StartupInfo.hStdInput = input.value;
    startup.StartupInfo.hStdOutput = output.value;
    startup.StartupInfo.hStdError = errors.value;
    startup.lpAttributeList = attrs.list;
    PROCESS_INFORMATION pi{};
    if (!CreateProcessW(argv[1], line.data(), nullptr, nullptr, TRUE,
                        CREATE_SUSPENDED | CREATE_NO_WINDOW | EXTENDED_STARTUPINFO_PRESENT,
                        nullptr, nullptr, &startup.StartupInfo, &pi)) return refused;
    Handle worker(pi.hProcess), gate(pi.hThread);
    BOOL member = FALSE;
    FILETIME created{}, exited{}, kernel{}, user{};
    if (!IsProcessInJob(worker.value, job.value, &member) || !member ||
        !GetProcessTimes(GetCurrentProcess(), &created, &exited, &kernel, &user)) return stop(job.value, refused);
    ULARGE_INTEGER ticks{};
    ticks.LowPart = created.dwLowDateTime;
    ticks.HighPart = created.dwHighDateTime;
    // Only the owner can write the initial line. The target has never run.
    char header[112]{};
    int count = sprintf_s(header, "READY %lu %lu %llu\n", GetCurrentProcessId(), pi.dwProcessId, ticks.QuadPart);
    DWORD bytes = 0;
    if (count < 1 || !WriteFile(output.value, header, static_cast<DWORD>(count), &bytes, nullptr)
        || bytes != static_cast<DWORD>(count)) return stop(job.value, refused);
    char token = 0;
    if (!ReadFile(control, &token, 1, &bytes, nullptr) || bytes != 1 || token != 'G') return stop(job.value, cancelled);
    if (ResumeThread(gate.value) != 1) return stop(job.value, abnormal);
    for (;;) {
        DWORD status = WaitForSingleObject(worker.value, 40);
        if (status == WAIT_OBJECT_0) break;
        if (status != WAIT_TIMEOUT || !PeekNamedPipe(control, nullptr, 0, nullptr, &bytes, nullptr) || bytes)
            return stop(job.value, cancelled);
    }
    DWORD code = 0;
    if (!GetExitCodeProcess(worker.value, &code)) return stop(job.value, abnormal);
    // Only our own job can be stopped. A lingering descendant makes the work fail.
    if (!drained(job.value, 250)) return stop(job.value, residual);
    return code <= 255 ? base + static_cast<int>(code) : abnormal;
}
} // namespace
int wmain(int argc, wchar_t** argv) {
    try { return supervise(argc, argv); }
    catch (...) { return unknown; }
}
