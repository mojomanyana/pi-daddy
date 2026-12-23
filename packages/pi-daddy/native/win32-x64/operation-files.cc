// Windows-only file checks for the local operation-result store. This helper does not
// inspect user content, execute commands, change ACLs, or establish worker settlement.
#define NOMINMAX
#define WIN32_LEAN_AND_MEAN
#define NAPI_VERSION 8
#include <windows.h>
#include <aclapi.h>
#include <node_api.h>
#include <string>
#include <cwchar>
#include <cstdint>

namespace {
struct Handle {
  HANDLE h{INVALID_HANDLE_VALUE};
  ~Handle() { if (h && h != INVALID_HANDLE_VALUE) CloseHandle(h); }
};
struct Descriptor {
  PSECURITY_DESCRIPTOR p{};
  ~Descriptor() { if (p) LocalFree(p); }
};

bool privateEntry(HANDLE file) {
  Handle token;
  if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &token.h)) return false;
  alignas(TOKEN_USER) BYTE buf[sizeof(TOKEN_USER) + SECURITY_MAX_SID_SIZE + 16]{};
  DWORD used = 0;
  if (!GetTokenInformation(token.h, TokenUser, buf, sizeof(buf), &used)) return false;
  const auto user = reinterpret_cast<TOKEN_USER*>(buf)->User.Sid;
  Descriptor sd;
  PACL acl{};
  PSID owner{};
  if (GetSecurityInfo(file, SE_FILE_OBJECT, OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION,
                      &owner, nullptr, &acl, nullptr, &sd.p) != ERROR_SUCCESS ||
      !owner || !IsValidSid(owner) || !EqualSid(owner, user) || !acl || !IsValidAcl(acl)) return false;
  bool ownAllow = false;
  for (DWORD i = 0; i < acl->AceCount; ++i) {
    void* raw{};
    if (!GetAce(acl, i, &raw) || !raw) return false;
    const auto header = static_cast<ACE_HEADER*>(raw);
    if (header->AceType == ACCESS_DENIED_ACE_TYPE) continue;
    // Refuse ACL types that this narrow verification path does not understand.
    if (header->AceType != ACCESS_ALLOWED_ACE_TYPE ||
        header->AceSize < sizeof(ACCESS_ALLOWED_ACE)) return false;
    const auto sid = static_cast<PSID>(&static_cast<ACCESS_ALLOWED_ACE*>(raw)->SidStart);
    if (!IsValidSid(sid)) return false;
    // Python and other private-profile creators can grant OWNER RIGHTS (S-1-3-4)
    // instead of embedding the owner's SID. The account owner was verified above.
    if (EqualSid(sid, user) || IsWellKnownSid(sid, WinCreatorOwnerRightsSid)) {
      if (!(header->AceFlags & INHERIT_ONLY_ACE)) ownAllow = true;
    } else if (!IsWellKnownSid(sid, WinLocalSystemSid) &&
               !IsWellKnownSid(sid, WinBuiltinAdministratorsSid)) return false;
  }
  return ownAllow;
}

bool pathValue(napi_env env, napi_value arg, std::wstring& result) {
  static_assert(sizeof(wchar_t) == sizeof(char16_t));
  size_t n = 0, read = 0;
  if (napi_get_value_string_utf16(env, arg, nullptr, 0, &n) != napi_ok ||
      n < 4 || n > 32760) return false;
  result.resize(n + 1);
  if (napi_get_value_string_utf16(env, arg, reinterpret_cast<char16_t*>(result.data()),
                                  n + 1, &read) != napi_ok || read != n || wcslen(result.c_str()) != n) return false;
  result.resize(n);
  if (result[1] != L':' || result[2] != L'\\' ||
      result.find_first_of(L":/", 2) != std::wstring::npos ||
      result.find(L"\\..\\") != std::wstring::npos || result.find(L"\\.\\") != std::wstring::npos ||
      GetDriveTypeW(result.substr(0, 3).c_str()) != DRIVE_FIXED) return false;
  result.insert(0, L"\\\\?\\");
  return true;
}
napi_value error(napi_env env, const char* msg) {
  napi_throw_error(env, "EPRIVATE", msg);
  return nullptr;
}
napi_value inspect(napi_env env, napi_callback_info info) {
  size_t n = 2; napi_value args[2]{}, out{}; bool dir = false; std::wstring path;
  if (napi_get_cb_info(env, info, &n, args, nullptr, nullptr) != napi_ok || n != 2 ||
      !pathValue(env, args[0], path) || napi_get_value_bool(env, args[1], &dir) != napi_ok)
    return error(env, "Unsupported private operation path");
  Handle f;
  f.h = CreateFileW(path.c_str(), FILE_READ_ATTRIBUTES | READ_CONTROL,
      FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING,
      FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS, nullptr);
  BY_HANDLE_FILE_INFORMATION stat{};
  if (f.h == INVALID_HANDLE_VALUE || GetFileType(f.h) != FILE_TYPE_DISK ||
      !GetFileInformationByHandle(f.h, &stat) || (stat.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) ||
      (!!(stat.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != dir) ||
      (!dir && stat.nNumberOfLinks != 1) || !privateEntry(f.h))
    return error(env, "Operation entry is not private, local and owned by this account");
  const uint64_t id = (static_cast<uint64_t>(stat.nFileIndexHigh) << 32) | stat.nFileIndexLow;
  if (!id || napi_create_bigint_uint64(env, id, &out) != napi_ok) return error(env, "File identity unavailable");
  return out;
}
// Same directory, same volume, no replacement and no cross-device copy fallback.
napi_value publish(napi_env env, napi_callback_info info) {
  size_t n = 2; napi_value args[2]{}, out{}; std::wstring temp, dest;
  if (napi_get_cb_info(env, info, &n, args, nullptr, nullptr) != napi_ok || n != 2 ||
      !pathValue(env, args[0], temp) || !pathValue(env, args[1], dest) ||
      temp.substr(0, temp.rfind(L'\\')) != dest.substr(0, dest.rfind(L'\\')) ||
      temp.rfind(dest + L".", 0) != 0 || temp.size() != dest.size() + 41 ||
      temp.substr(temp.size()-4) != L".tmp") return error(env, "Invalid publication path");
  const BOOL moved = MoveFileExW(temp.c_str(), dest.c_str(), MOVEFILE_WRITE_THROUGH);
  if (!moved) {
    const DWORD code = GetLastError();
    if (code != ERROR_FILE_EXISTS && code != ERROR_ALREADY_EXISTS)
      return error(env, "Cannot publish operation result");
  }
  if (napi_get_boolean(env, !!moved, &out) != napi_ok) return error(env, "Publication status unavailable");
  return out;
}
napi_value init(napi_env env, napi_value exports) {
  napi_value check{}, move{};
  if (napi_create_function(env, "inspect", NAPI_AUTO_LENGTH, inspect, nullptr, &check) != napi_ok ||
      napi_create_function(env, "publish", NAPI_AUTO_LENGTH, publish, nullptr, &move) != napi_ok ||
      napi_set_named_property(env, exports, "inspect", check) != napi_ok ||
      napi_set_named_property(env, exports, "publish", move) != napi_ok)
    return error(env, "Operation file support unavailable");
  return exports;
}
}  // namespace
NAPI_MODULE(operation_files, init)
