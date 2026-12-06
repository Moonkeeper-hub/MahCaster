#pragma once
#include <QString>
#include <QJsonObject>
#include <windows.h>

class Handle {
public:
  explicit Handle(HANDLE value = nullptr) : value(value) {}
  ~Handle() { reset(); }
  Handle(const Handle &) = delete;
  Handle &operator=(const Handle &) = delete;
  void reset(HANDLE next = nullptr) {
    if (*this) CloseHandle(value);
    value = next;
  }
  explicit operator bool() const { return value && value != INVALID_HANDLE_VALUE; }
  operator HANDLE() const { return value; }
private:
  HANDLE value;
};

class ServerProcess {
public:
  bool start(const QString &node, const QString &script, const QString &dataDir, int port);
  void requestStop();
  void close();
  bool running() const;
  DWORD pid() const { return processId; }
  QString instance() const { return instanceId; }
  static DWORD portOwner(int port);
  static bool clearOrphan(const QJsonObject &identity, const QString &dataDir, const QString &node, int port);
private:
  Handle job;
  Handle process;
  Handle stdinWrite;
  DWORD processId = 0;
  QString instanceId;
};
