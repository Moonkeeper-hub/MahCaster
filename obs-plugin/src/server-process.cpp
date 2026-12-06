#include <winsock2.h>
#include "server-process.hpp"
#include <iphlpapi.h>
#include <obs-module.h>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>
#include <QProcessEnvironment>
#include <QSaveFile>
#include <QUuid>
#include <algorithm>
#include <vector>

namespace {
QString creationTime(HANDLE process) {
  FILETIME created{}, exited{}, kernel{}, user{};
  if (!GetProcessTimes(process, &created, &exited, &kernel, &user)) return {};
  return QString::number((quint64(created.dwHighDateTime) << 32) | created.dwLowDateTime);
}

QString ownerFile(const QString &dir, int port) {
  return QDir(dir).filePath(QString("owner-%1.json").arg(port));
}

QString imagePath(HANDLE process) {
  wchar_t name[32768];
  DWORD size = DWORD(std::size(name));
  if (!QueryFullProcessImageNameW(process, 0, name, &size)) return {};
  return QDir::cleanPath(QDir::fromNativeSeparators(QString::fromWCharArray(name, size)));
}

bool failure(const char *step) {
  blog(LOG_ERROR, "[MahCaster] %s failed (Win32 %lu)", step, GetLastError());
  return false;
}

struct Attributes {
  std::vector<std::byte> buffer;
  LPPROC_THREAD_ATTRIBUTE_LIST list = nullptr;
  bool init() {
    SIZE_T size = 0;
    InitializeProcThreadAttributeList(nullptr, 2, 0, &size);
    buffer.resize(size);
    auto attributes = reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(buffer.data());
    if (!InitializeProcThreadAttributeList(attributes, 2, 0, &size)) return false;
    list = attributes;
    return true;
  }
  ~Attributes() { if (list) DeleteProcThreadAttributeList(list); }
};
}

bool ServerProcess::start(const QString &node, const QString &script, const QString &dataDir, int port) {
  close();
  job.reset(CreateJobObjectW(nullptr, nullptr));
  if (!job) return failure("CreateJobObjectW");
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
  limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
  if (!SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limits, sizeof(limits)))
    return failure("SetInformationJobObject");
  blog(LOG_INFO, "[MahCaster] Job Object created with kill-on-close");

  SECURITY_ATTRIBUTES inherit{sizeof(inherit), nullptr, TRUE};
  HANDLE readPipe = nullptr, writePipe = nullptr;
  if (!CreatePipe(&readPipe, &writePipe, &inherit, 0)) return failure("CreatePipe");
  Handle stdinRead(readPipe);
  stdinWrite.reset(writePipe);
  if (!SetHandleInformation(stdinWrite, HANDLE_FLAG_INHERIT, 0)) return failure("SetHandleInformation");
  const auto logPath = QDir(dataDir).filePath("server.log").toStdWString();
  Handle log(CreateFileW(logPath.c_str(), FILE_APPEND_DATA, FILE_SHARE_READ | FILE_SHARE_WRITE,
                        &inherit, OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr));
  if (!log) return failure("Open server.log");
  // Pass only the child I/O handles. Job membership is established at process creation.
  Attributes attrs;
  if (!attrs.init()) return failure("InitializeProcThreadAttributeList");
  HANDLE inherited[]{stdinRead, log};
  HANDLE jobs[]{job};
  if (!UpdateProcThreadAttribute(attrs.list, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, inherited, sizeof(inherited), nullptr, nullptr) ||
      !UpdateProcThreadAttribute(attrs.list, 0, PROC_THREAD_ATTRIBUTE_JOB_LIST, jobs, sizeof(jobs), nullptr, nullptr))
    return failure("UpdateProcThreadAttribute");

  instanceId = QUuid::createUuid().toString(QUuid::WithoutBraces);
  QProcessEnvironment env = QProcessEnvironment::systemEnvironment();
  env.remove("NODE_OPTIONS");
  env.remove("NODE_PATH");
  env.insert("PORT", QString::number(port));
  env.insert("BROADCAST_DATA", QDir(dataDir).filePath("state.json"));
  env.insert("MACRA_OBS_INSTANCE", instanceId);
  auto entries = env.toStringList();
  std::sort(entries.begin(), entries.end(), [](const QString &a, const QString &b) { return a.compare(b, Qt::CaseInsensitive) < 0; });
  QString block;
  for (const auto &entry : entries) { block += entry; block += QChar(0); }
  block += QChar(0);
  STARTUPINFOEXW startup{};
  startup.StartupInfo.cb = sizeof(startup);
  startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
  startup.StartupInfo.hStdInput = stdinRead;
  startup.StartupInfo.hStdOutput = log;
  startup.StartupInfo.hStdError = log;
  startup.lpAttributeList = attrs.list;
  PROCESS_INFORMATION info{};
  auto program = QDir::toNativeSeparators(node).toStdWString();
  auto directory = QFileInfo(script).absolutePath().toStdWString();
  auto command = QString("\"%1\" \"%2\"").arg(node, script).toStdWString();
  if (!CreateProcessW(program.c_str(), command.data(), nullptr, nullptr, TRUE,
                      CREATE_SUSPENDED | CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT | EXTENDED_STARTUPINFO_PRESENT,
                      const_cast<ushort *>(block.utf16()), directory.c_str(), &startup.StartupInfo, &info))
    return failure("CreateProcessW with Job Object");
  process.reset(info.hProcess);
  Handle thread(info.hThread);
  processId = info.dwProcessId;
  BOOL inJob = FALSE;
  if (!IsProcessInJob(process, job, &inJob) || !inJob) {
    failure("Verify Job Object membership");
    TerminateProcess(process, 1);
    close();
    return false;
  }
  QSaveFile owner(ownerFile(dataDir, port));
  const QJsonObject record{
    {"obsPid", qint64(GetCurrentProcessId())}, {"obsCreated", creationTime(GetCurrentProcess())},
    {"serverPid", qint64(processId)}, {"serverCreated", creationTime(process)},
    {"instanceId", instanceId}, {"executable", imagePath(process)}, {"version", MACRA_VERSION},
    {"buildId", MACRA_BUILD_ID}
  };
  if (!owner.open(QIODevice::WriteOnly) || owner.write(QJsonDocument(record).toJson()) < 0 || !owner.commit()) {
    blog(LOG_ERROR, "[MahCaster] cannot save process ownership record");
    close();
    return false;
  }
  if (ResumeThread(thread) == DWORD(-1)) {
    failure("ResumeThread");
    close();
    return false;
  }
  blog(LOG_INFO, "[MahCaster] Node started in Job Object pid=%lu instance=%s", processId, qPrintable(instanceId));
  return true;
}

void ServerProcess::requestStop() {
  // EOF signals graceful shutdown. No public termination endpoint is needed.
  stdinWrite.reset();
}

void ServerProcess::close() {
  requestStop();
  job.reset();
  process.reset();
  processId = 0;
  instanceId.clear();
}

bool ServerProcess::running() const {
  return process && WaitForSingleObject(process, 0) == WAIT_TIMEOUT;
}

DWORD ServerProcess::portOwner(int port) {
  DWORD size = 0;
  GetExtendedTcpTable(nullptr, &size, FALSE, AF_INET, TCP_TABLE_OWNER_PID_LISTENER, 0);
  for (int attempt = 0; attempt < 3 && size; ++attempt) {
    std::vector<std::byte> bytes(size);
    const auto status = GetExtendedTcpTable(bytes.data(), &size, FALSE, AF_INET, TCP_TABLE_OWNER_PID_LISTENER, 0);
    if (status == ERROR_INSUFFICIENT_BUFFER) continue;
    if (status != NO_ERROR) return 0;
    const auto table = reinterpret_cast<const MIB_TCPTABLE_OWNER_PID *>(bytes.data());
    for (DWORD i = 0; i < table->dwNumEntries; ++i) {
      const auto &row = table->table[i];
      if (ntohs(u_short(row.dwLocalPort)) == port && (row.dwLocalAddr == 0 || row.dwLocalAddr == htonl(INADDR_LOOPBACK)))
        return row.dwOwningPid;
    }
    return 0;
  }
  return 0;
}

bool ServerProcess::clearOrphan(const QJsonObject &identity, const QString &dataDir, const QString &node, int port) {
  if (identity.value("name") != "macra-broadcast" || identity.value("mode") != "obs-managed") return false;
  QFile file(ownerFile(dataDir, port));
  if (!file.open(QIODevice::ReadOnly)) return false;
  const auto record = QJsonDocument::fromJson(file.readAll()).object();
  const auto pid = DWORD(record.value("serverPid").toInteger());
  const auto obsPid = DWORD(record.value("obsPid").toInteger());
  if (!pid || !obsPid || identity.value("pid").toInteger() != pid || portOwner(port) != pid ||
      identity.value("instanceId").toString().isEmpty() || record.value("instanceId") != identity.value("instanceId") ||
      record.value("version") != identity.value("version") || record.value("buildId") != identity.value("buildId"))
    return false;
  Handle owner(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, FALSE, obsPid));
  if (owner) {
    const auto created = creationTime(owner);
    if (created.isEmpty() || (created == record.value("obsCreated").toString() && WaitForSingleObject(owner, 0) != WAIT_OBJECT_0))
      return false;
  } else if (GetLastError() != ERROR_INVALID_PARAMETER) {
    return false;
  }
  Handle orphan(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_TERMINATE, FALSE, pid));
  const auto executable = orphan ? imagePath(orphan) : QString();
  if (executable.isEmpty() || executable.compare(QDir::cleanPath(node), Qt::CaseInsensitive) != 0 ||
      executable.compare(record.value("executable").toString(), Qt::CaseInsensitive) != 0 ||
      record.value("serverCreated").toString().isEmpty() || creationTime(orphan) != record.value("serverCreated").toString() ||
      portOwner(port) != pid)
    return false;
  blog(LOG_WARNING, "[MahCaster] verified orphan pid=%lu owner pid=%lu instance=%s", pid, obsPid,
       qPrintable(identity.value("instanceId").toString()));
  return TerminateProcess(orphan, 1) || failure("Stop verified orphan");
}
