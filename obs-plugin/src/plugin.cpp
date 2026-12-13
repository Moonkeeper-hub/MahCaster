#include <obs-module.h>
#include <obs-frontend-api.h>
#include <browser-panel.hpp>
#include <QApplication>
#include <QDir>
#include <QDialog>
#include <QDialogButtonBox>
#include <QCheckBox>
#include <QFormLayout>
#include <QSpinBox>
#include <QFileInfo>
#include <QDockWidget>
#include <QInputDialog>
#include <QJsonDocument>
#include <QJsonObject>
#include <QLabel>
#include <QMainWindow>
#include <QMessageBox>
#include <QNetworkAccessManager>
#include <QNetworkReply>
#include <QNetworkRequest>
#include <QElapsedTimer>
#include <QNetworkProxy>
#include <QPointer>
#include "server-process.hpp"
#include <QPushButton>
#include <QSettings>
#include <QStackedWidget>
#include <QTimer>
#include <QUrl>
#include <windows.h>
#include <algorithm>

OBS_DECLARE_MODULE()
OBS_MODULE_USE_DEFAULT_LOCALE("macra-broadcast", "en-US")
MODULE_EXPORT const char *obs_module_author(void) { return "MahCaster contributors"; }
MODULE_EXPORT const char *obs_module_description(void) { return "MahCaster OBS integration"; }

namespace {
constexpr auto dockId = "macra-broadcast-dock";
constexpr auto keyRole = "macra.broadcast.role";
struct SourceSpec {
  const char *role;
  const char *name;
  const char *path;
  int width;
  int height;
  float x;
  float y;
};
constexpr SourceSpec sources[] = {
  {"player-1", u8"MaCRa — Игрок 1", "/overlay/player/1", 640, 110, 40.f, 40.f},
  {"player-2", u8"MaCRa — Игрок 2", "/overlay/player/2", 640, 110, 1240.f, 40.f},
  {"player-3", u8"MaCRa — Игрок 3", "/overlay/player/3", 640, 110, 40.f, 900.f},
  {"player-4", u8"MaCRa — Игрок 4", "/overlay/player/4", 640, 110, 1240.f, 900.f},
  {"program", u8"MaCRa — Program", "/overlay/program", 1920, 1080, 0.f, 0.f},
  {"round", u8"MaCRa — Сдача", "/overlay/round", 464, 120, 888.f, 40.f},
};
constexpr int sourceCount=sizeof(sources)/sizeof(sources[0]);
class Plugin {
public:
  enum class Phase { Stopped, Starting, Ready, Failed, Stopping };
  ServerProcess process;
  Handle portMutex;
  QNetworkAccessManager network;
  QPointer<QNetworkReply> pending;
  QElapsedTimer deadline;
  QTimer poll;
  QStackedWidget *dock = nullptr;
  QLabel *status = nullptr;
  QPointer<QCefWidget> browser;
  Phase phase = Phase::Stopped;
  int port = 4177;
  int nextPort = 0;
  int failures = 0;
  DWORD lastPortOwner = DWORD(-1);
  bool closing = false;
  bool autoStart = true;
  bool manualStart = false;
  bool frontendReady = false;
  QString configDir, nodePath, serverPath, instance;
  QString explanation;
  std::function<void()> pendingScene;

  static QString moduleFile(const char *file) {
    char *value = obs_module_file(file);
    if (!value) return {};
    QString result = QDir::cleanPath(QFileInfo(QString::fromUtf8(value)).absoluteFilePath());
    bfree(value);
    return result;
  }

  Plugin() {
    char *dir = obs_module_config_path("");
    if (dir) { configDir = QDir::cleanPath(QFileInfo(QString::fromUtf8(dir)).absoluteFilePath()); bfree(dir); }
    QDir().mkpath(configDir);
    nodePath = moduleFile("runtime/node.exe");
    serverPath = moduleFile("web/src/server.js");
    QSettings settings(QDir(configDir).filePath("plugin.ini"), QSettings::IniFormat);
    port = settings.value("port", 4177).toInt();
    autoStart = settings.value("autoStart", true).toBool();
    if (port < 1024 || port > 65535) port = 4177;
    network.setProxy(QNetworkProxy::NoProxy);
    poll.setSingleShot(true);
    QObject::connect(&poll, &QTimer::timeout, &network, [this] { probe(); });
    blog(LOG_INFO, "[MahCaster] DLL %s build=%s install=%s data=%s", MACRA_VERSION, MACRA_BUILD_ID,
         QDir::toNativeSeparators(QFileInfo(serverPath).absolutePath()).toUtf8().constData(),
         QDir::toNativeSeparators(configDir).toUtf8().constData());
    poll.start(0);
  }

  ~Plugin() { shutdown(); }
  QString base() const { return QString("http://127.0.0.1:%1").arg(port); }
  bool ready() const { return phase==Phase::Ready; }
  QString urlFor(const char *path) const {
    return base()+path+"?build="+MACRA_BUILD_ID+"&instance="+instance;
  }

  void setPhase(Phase next, const QString &message) {
    static const char *names[]{"STOPPED","STARTING","READY","FAILED","STOPPING"};
    if (next != phase || explanation != message) {
      blog(LOG_INFO, "[MahCaster] state=%s port=%d %s", names[int(next)], port, message.toUtf8().constData());
    }
    phase=next;
    explanation=message;
    if(status) status->setText(message);
    if(dock && !ready()) dock->setCurrentIndex(0);
  }

  void shutdown() {
    if(closing)return;
    closing=true;
    poll.stop();
    if(pending){QObject::disconnect(pending,nullptr,&network,nullptr);pending->abort();pending->deleteLater();}
    if(browser)browser->closeBrowser();
    if(dock)obs_frontend_remove_dock(dockId);
    dock=nullptr;browser=nullptr;status=nullptr;
    process.requestStop();
    QElapsedTimer wait;wait.start();
    while(process.running() && wait.elapsed()<1000) Sleep(15);
    if(process.running()) blog(LOG_WARNING,"[MahCaster] server exit timeout; closing Job Object pid=%lu",process.pid());
    else if(process.pid()) blog(LOG_INFO,"[MahCaster] server stopped pid=%lu",process.pid());
    process.close();
    portMutex.reset();
  }

  void tryStart() {
    if(!autoStart&&!manualStart){setPhase(Phase::Stopped,QString::fromUtf8(u8"Автозапуск отключён. Сервер можно запустить через меню."));return;}
    if(failures>=4)return;
    if(nodePath.isEmpty()||serverPath.isEmpty()){
      failures=4;setPhase(Phase::Failed,QString::fromUtf8(u8"Сервер или Node.js не найдены в пакете."));return;
    }
    if(!portMutex){
      const auto name=QString("Local\\MaCRaBroadcast.Port.%1").arg(port).toStdWString();
      SetLastError(ERROR_SUCCESS);
      portMutex.reset(CreateMutexW(nullptr,FALSE,name.c_str()));
      const DWORD error=GetLastError();
      if(!portMutex||error==ERROR_ALREADY_EXISTS){portMutex.reset();return;}
    }
    if(ServerProcess::portOwner(port)){portMutex.reset();return;}
    if(!process.start(nodePath,serverPath,configDir,port)){
      process.close();portMutex.reset();++failures;
      setPhase(Phase::Failed,QString::fromUtf8(u8"Не удалось запустить защищённый процесс сервера. См. журнал OBS."));
      return;
    }
    deadline.restart();
    setPhase(Phase::Starting,QString::fromUtf8(u8"Ожидание готовности HTTP…"));
  }

  void handleIdentity(const QJsonObject &data, int httpStatus, DWORD owner) {
    const auto reportedPid=data.value("pid").toInteger();
    const auto foundInstance=data.value("instanceId").toString();
    const bool own=process.running() && reportedPid==process.pid() && foundInstance==process.instance();
    const bool macra=data.value("name")=="macra-broadcast";
    if(macra&&!own && reportedPid==owner && ServerProcess::clearOrphan(data,configDir,nodePath,port)){
      instance.clear();
      setPhase(Phase::Starting,QString::fromUtf8(u8"Освобождается порт осиротевшего сервера."));
      return;
    }
    if(own&&httpStatus==503)return;
    if(httpStatus!=200||!macra||reportedPid!=owner||foundInstance.isEmpty()||
       data.value("version")!=MACRA_VERSION||data.value("buildId")!=MACRA_BUILD_ID||!data.value("ready").toBool()){
      instance.clear();
      setPhase(Phase::Failed,QString::fromUtf8(u8"Порт занят несовместимым или неопознанным сервером. Проверьте журнал или выберите другой порт."));
      return;
    }
    if(ready()&&instance==foundInstance)return;
    failures=0;
    manualStart=false;
    instance=foundInstance;
    setPhase(Phase::Ready,QString::fromUtf8(own?u8"Сервер готов":u8"Подключён совместимый внешний сервер"));
    blog(LOG_INFO,"[MahCaster] HTTP ready pid=%lu instance=%s owned=%d",owner,qPrintable(instance),own);
    if(frontendReady)restorePages();
  }

  void probe() {
    if(closing)return;
    if(phase==Phase::Stopping){
      if(process.running()&&deadline.elapsed()<1100){poll.start(100);return;}
      if(process.running())blog(LOG_WARNING,"[MahCaster] stopping server with Job Object pid=%lu",process.pid());
      process.close();portMutex.reset();
      if(nextPort){port=nextPort;nextPort=0;lastPortOwner=DWORD(-1);}
      setPhase(Phase::Stopped,QString::fromUtf8(u8"Сервер остановлен"));
    }
    if(process.pid()&&!process.running()){
      blog(LOG_WARNING,"[MahCaster] owned server exited pid=%lu",process.pid());
      process.close();portMutex.reset();instance.clear();++failures;
      setPhase(Phase::Failed,QString::fromUtf8(u8"Сервер завершился. Ожидание повторного запуска…"));
      poll.start(std::min(4000,250*(1<<std::min(failures,4))));
      return;
    }
    if(process.running()&&phase!=Phase::Ready&&deadline.elapsed()>15000){
      process.close();portMutex.reset();++failures;
      setPhase(Phase::Failed,QString::fromUtf8(u8"Сервер не подтвердил готовность за 15 секунд."));
      poll.start(2000);return;
    }
    if(pending)return;
    const DWORD owner=ServerProcess::portOwner(port);
    if(owner!=lastPortOwner){
      blog(LOG_INFO,"[MahCaster] TCP port=%d owner=%lu owned-server=%lu",port,owner,process.pid());
      lastPortOwner=owner;
    }
    if(!owner&&!process.running()){
      tryStart();
      poll.start(process.running()?200:1000+500*std::min(failures,4));
      return;
    }
    if(!owner){poll.start(200);return;}
    QNetworkRequest request(QUrl(base()+"/api/identity"));
    request.setTransferTimeout(1000);
    request.setAttribute(QNetworkRequest::RedirectPolicyAttribute,QNetworkRequest::ManualRedirectPolicy);
    auto *reply=network.get(request);
    pending=reply;
    QObject::connect(reply,&QNetworkReply::finished,&network,[this,reply,owner]{
      const auto http=reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt();
      const auto error=reply->error();
      const auto data=reply->isOpen() && (http==200||http==503)
        ? QJsonDocument::fromJson(reply->readAll()).object() : QJsonObject();
      pending=nullptr;reply->deleteLater();
      if(closing)return;
      if(phase!=Phase::Stopping){
        if(error!=QNetworkReply::NoError && http!=503 && phase!=Phase::Failed)
          blog(LOG_WARNING,"[MahCaster] health request failed HTTP=%d Qt=%d",http,int(error));
        handleIdentity(data,http,owner);
      }
      poll.start(phase==Phase::Starting||phase==Phase::Stopping?200:1000);
    });
  }

  void addDock() {
    if(dock)return;
    dock=new QStackedWidget;
    dock->setMinimumSize(185,180);
    status=new QLabel(explanation);status->setWordWrap(true);
    dock->addWidget(status);
    if(!obs_frontend_add_dock_by_id(dockId,"MahCaster",dock)){delete dock;dock=nullptr;status=nullptr;return;}
    blog(LOG_INFO,"[MahCaster] dock registered");
    QSettings settings(QDir(configDir).filePath("plugin.ini"),QSettings::IniFormat);
    if(!settings.value("dockShown",false).toBool()){
      settings.setValue("dockShown",true);
      if(auto *window=qobject_cast<QDockWidget*>(dock->parentWidget())){
        if(window->isFloating())window->resize(340,640);
        window->show();
      }
    }
  }

  void restorePages() {
    addDock();
    if(dock&&!browser){
      QCef *cef=obs_browser_init_panel();
      if(cef&&obs_browser_qcef_version()>=3){
        browser=cef->create_widget(dock,urlFor("/control").toStdString(),nullptr);
        if(browser)dock->addWidget(browser);
      }
    }else if(browser){
      browser->setURL(urlFor("/control").toStdString());
    }
    if(dock&&browser){dock->setCurrentWidget(browser);blog(LOG_INFO,"[MahCaster] dock navigated to ready server");}
    else if(status)status->setText(QString::fromUtf8(u8"Интерфейс obs-browser недоступен. Откройте /control во внешнем браузере."));
    refreshSources();
    if(pendingScene){auto action=std::move(pendingScene);pendingScene={};action();}
  }
  void openDock() {
    addDock(); if(!dock){QMessageBox::warning(nullptr,"MahCaster",QString::fromUtf8(u8"Встроенная браузерная панель недоступна."));return;}
    if(auto *d=qobject_cast<QDockWidget*>(dock->parentWidget())){d->show();d->raise();}
  }
  void onboarding() {
    QSettings settings(configDir+"/plugin.ini",QSettings::IniFormat);if(settings.value("onboardingSeen",false).toBool())return;
    settings.setValue("onboardingSeen",true);
    QMessageBox box(QMessageBox::Information,"MahCaster",QString::fromUtf8(u8"Добавить графику MahCaster? Ваши сцены не изменятся без выбора."),QMessageBox::NoButton,static_cast<QWidget*>(obs_frontend_get_main_window()));
    auto *currentButton=box.addButton(QString::fromUtf8(u8"В текущую сцену"),QMessageBox::AcceptRole);
    auto *sceneButton=box.addButton(QString::fromUtf8(u8"Создать MaCRa Graphics"),QMessageBox::ActionRole);
    box.addButton(QString::fromUtf8(u8"Позже"),QMessageBox::RejectRole);box.exec();
    if(box.clickedButton()==currentButton)current();else if(box.clickedButton()==sceneButton)separate();
    if(box.clickedButton()!=nullptr)openDock();
  }
  static bool findRole(void *data,obs_source_t *source) {
    auto pair=static_cast<std::pair<const char*,obs_source_t*>*>(data);obs_data_t *privateData=obs_source_get_private_settings(source);
    bool match=strcmp(obs_data_get_string(privateData,keyRole),pair->first)==0;obs_data_release(privateData);
    if(match){pair->second=obs_source_get_ref(source);return false;}return true;
  }
  void refreshSources(bool reload = false) {
    for(const auto &spec:sources){
      std::pair<const char*,obs_source_t*> found{spec.role,nullptr};
      obs_enum_sources(findRole,&found);
      if(!found.second)continue;
      auto *settings=obs_source_get_settings(found.second);
      // A changed URL forces obs-browser to create a fresh navigation after health is ready.
      const auto url=urlFor(spec.path).toUtf8();
      if(url!=obs_data_get_string(settings,"url")){
        obs_data_set_string(settings,"url",url.constData());
        obs_source_update(found.second,settings);
      }else if(reload){
        if(auto *properties=obs_source_properties(found.second)){
          if(auto *button=obs_properties_get(properties,"refreshnocache"))obs_property_button_clicked(button,found.second);
          obs_properties_destroy(properties);
        }
      }
      obs_data_release(settings);
      obs_source_release(found.second);
    }
    blog(LOG_INFO,"[MahCaster] managed sources restored instance=%s",qPrintable(instance));
  }
  static bool findItem(obs_scene_t *,obs_sceneitem_t *item,void *data) {
    auto pair=static_cast<std::pair<obs_source_t*,bool>*>(data);if(obs_sceneitem_get_source(item)==pair->first){pair->second=true;return false;}return true;
  }
  void populate(obs_scene_t *scene) {
    if(!scene)return;obs_video_info video{};obs_get_video_info(&video);float factor=video.base_width&&video.base_height?std::min(float(video.base_width)/1920.f,float(video.base_height)/1080.f):1.f;float left=(float(video.base_width)-1920.f*factor)/2.f,top=(float(video.base_height)-1080.f*factor)/2.f;
    for(const auto &spec:sources) {
      std::pair<const char*,obs_source_t*> found{spec.role,nullptr};obs_enum_sources(findRole,&found);obs_source_t *source=found.second;
      if(!source){obs_data_t *settings=obs_data_create();obs_data_set_string(settings,"url",urlFor(spec.path).toUtf8().constData());obs_data_set_int(settings,"width",spec.width);obs_data_set_int(settings,"height",spec.height);obs_data_set_int(settings,"fps",60);obs_data_set_bool(settings,"shutdown",false);obs_data_set_bool(settings,"restart_when_active",false);source=obs_source_create("browser_source",spec.name,settings,nullptr);obs_data_release(settings);if(!source){blog(LOG_ERROR,"[MahCaster] browser source unavailable");continue;}obs_data_t *privateData=obs_source_get_private_settings(source);obs_data_set_string(privateData,keyRole,spec.role);obs_data_release(privateData);}
      std::pair<obs_source_t*,bool> itemFound{source,false};obs_scene_enum_items(scene,findItem,&itemFound);
      if(!itemFound.second){auto *item=obs_scene_add(scene,source);if(item){vec2 position{};position.x=left+spec.x*factor;position.y=top+spec.y*factor;vec2 scale{};scale.x=scale.y=factor;obs_sceneitem_set_pos(item,&position);obs_sceneitem_set_scale(item,&scale);}}
      obs_source_release(source);
    }
  }
  void current() { if(!ready()){pendingScene=[this]{current();};return;} obs_source_t *src=obs_frontend_get_current_scene();if(src){populate(obs_scene_from_source(src));obs_source_release(src);} }
  void separate() { if(!ready()){pendingScene=[this]{separate();};return;} obs_source_t *existing=obs_get_source_by_name("MaCRa Graphics");obs_scene_t *scene=existing?obs_scene_from_source(existing):obs_scene_create("MaCRa Graphics");if(scene)populate(scene);if(existing)obs_source_release(existing);else if(scene)obs_scene_release(scene); }
  void restart() {
    if(ready()&&!process.running()){
      refreshSources(true);
      if(browser)browser->reloadPage();
      return;
    }
    manualStart=true;failures=0;instance.clear();
    setPhase(Phase::Stopping,QString::fromUtf8(u8"Перезапуск локального сервера…"));
    process.requestStop();
    deadline.restart();
    poll.start(0);
  }
  void settings() { QDialog dialog(static_cast<QWidget*>(obs_frontend_get_main_window()));dialog.setWindowTitle("MahCaster");QFormLayout form(&dialog);QSpinBox portBox;portBox.setRange(1024,65535);portBox.setValue(port);QCheckBox autoBox;autoBox.setChecked(autoStart);form.addRow(QString::fromUtf8(u8"Локальный порт"),&portBox);form.addRow(QString::fromUtf8(u8"Запускать сервер вместе с OBS"),&autoBox);QDialogButtonBox buttons(QDialogButtonBox::Ok|QDialogButtonBox::Cancel);form.addRow(&buttons);QObject::connect(&buttons,&QDialogButtonBox::accepted,&dialog,&QDialog::accept);QObject::connect(&buttons,&QDialogButtonBox::rejected,&dialog,&QDialog::reject);if(dialog.exec()!=QDialog::Accepted)return;int value=portBox.value();autoStart=autoBox.isChecked();QSettings s(configDir+"/plugin.ini",QSettings::IniFormat);s.setValue("autoStart",autoStart);if(value==port)return;
    nextPort=value;s.setValue("port",value);
    setPhase(Phase::Stopping,QString::fromUtf8(u8"Переключение порта…"));
    process.requestStop();
    failures=0;
    instance.clear();
    deadline.restart();
    poll.start(0);
  }
};
Plugin *plugin=nullptr;
#ifdef MACRA_INTEGRATION_TEST
void runIntegrationTest(int attempts=0) {
  if(qEnvironmentVariable("MACRA_ISOLATED_OBS_TEST")!="1" || !plugin)return;
  if(!plugin->ready()||!plugin->browser){
    if(attempts<60)QTimer::singleShot(500,&plugin->network,[attempts]{runIntegrationTest(attempts+1);});
    else blog(LOG_ERROR,"[MahCaster] test timed out waiting for the server and dock");
    return;
  }
  bool dockOk=plugin->dock && plugin->browser;
  bool serverOk=plugin->ready();
  plugin->current();plugin->current();
  obs_source_t *sceneSource=obs_frontend_get_current_scene();
  obs_scene_t *scene=sceneSource?obs_scene_from_source(sceneSource):nullptr;
  // Simulate a scene created by the five-source version.
  if(scene)if(auto *item=obs_scene_find_source(scene,sources[sourceCount-1].name))obs_sceneitem_remove(item);
  plugin->current();
  int count=0;if(scene)obs_scene_enum_items(scene,[](obs_scene_t*,obs_sceneitem_t *item,void *data){obs_data_t *p=obs_source_get_private_settings(obs_sceneitem_get_source(item));if(*obs_data_get_string(p,keyRole))++*static_cast<int*>(data);obs_data_release(p);return true;},&count);
  bool settingsOk=true;for(const auto &spec:sources){std::pair<const char*,obs_source_t*> entry{spec.role,nullptr};obs_enum_sources(Plugin::findRole,&entry);if(!entry.second){settingsOk=false;continue;}obs_data_t *s=obs_source_get_settings(entry.second);settingsOk=settingsOk&&obs_data_get_int(s,"width")==spec.width&&obs_data_get_int(s,"height")==spec.height&&QString::fromUtf8(obs_data_get_string(s,"url"))==plugin->urlFor(spec.path);obs_data_release(s);obs_source_release(entry.second);}
  std::pair<const char*,obs_source_t*> found{sources[0].role,nullptr};obs_enum_sources(Plugin::findRole,&found);
  bool renameOk=false,geometryOk=false;if(found.second){auto *item=scene?obs_scene_find_source(scene,obs_source_get_name(found.second)):nullptr;vec2 expected{};expected.x=321;expected.y=123;if(item)obs_sceneitem_set_pos(item,&expected);obs_source_set_name(found.second,"MaCRa test renamed");plugin->current();vec2 actual{};if(item)obs_sceneitem_get_pos(item,&actual);geometryOk=item&&actual.x==expected.x&&actual.y==expected.y;int after=0;if(scene)obs_scene_enum_items(scene,[](obs_scene_t*,obs_sceneitem_t *item,void *data){obs_data_t *p=obs_source_get_private_settings(obs_sceneitem_get_source(item));if(*obs_data_get_string(p,keyRole))++*static_cast<int*>(data);obs_data_release(p);return true;},&after);renameOk=after==sourceCount;obs_source_release(found.second);}
  if(sceneSource)obs_source_release(sceneSource);
  plugin->separate();obs_source_t *graphics=obs_get_source_by_name("MaCRa Graphics");bool sceneOk=graphics&&obs_scene_from_source(graphics);if(graphics)obs_source_release(graphics);
  blog(LOG_INFO,"[MahCaster] test server=%d dock=%d source_count=%d rename=%d separate=%d geometry=%d settings=%d",serverOk,dockOk,count,renameOk,sceneOk,geometryOk,settingsOk);
  obs_frontend_save();
  qint64 oldPid=plugin->process.pid();plugin->restart();
  QTimer::singleShot(3500,&plugin->network,[oldPid]{if(!plugin)return;blog(LOG_INFO,"[MahCaster] test restart=%d",plugin->ready()&&plugin->process.pid()!=oldPid&&plugin->process.pid()>0);if(auto *window=static_cast<QWidget*>(obs_frontend_get_main_window()))window->close();});
}
#endif
void frontendEvent(obs_frontend_event event,void *) { if(event==OBS_FRONTEND_EVENT_EXIT&&plugin)plugin->shutdown();if(event==OBS_FRONTEND_EVENT_FINISHED_LOADING&&plugin){plugin->frontendReady=true;plugin->addDock();if(plugin->ready())plugin->restorePages();
#ifdef MACRA_INTEGRATION_TEST
  if(qEnvironmentVariable("MACRA_ISOLATED_OBS_TEST")=="1")QTimer::singleShot(8000,&plugin->network,[]{runIntegrationTest();});
#else
  QTimer::singleShot(2000,&plugin->network,[]{if(plugin&&!plugin->closing)plugin->onboarding();});
#endif
} }
void actionDock(void*){plugin->openDock();} void actionCurrent(void*){plugin->current();} void actionSeparate(void*){plugin->separate();}
void actionRestart(void*){plugin->restart();} void actionSettings(void*){plugin->settings();}
void actionDiagnostic(void*){QMessageBox::information(nullptr,"MahCaster",QString::fromUtf8(u8"Сервер: %1\nПорт: %2\nКаталог данных: %3").arg(plugin->ready()?QString::fromUtf8(u8"подключён"):QString::fromUtf8(u8"недоступен")).arg(plugin->port).arg(QDir::toNativeSeparators(plugin->configDir)));}
}
bool obs_module_load(void) {
  plugin=new Plugin;
  obs_frontend_add_tools_menu_item(obs_module_text("OpenDock"),actionDock,nullptr);
  obs_frontend_add_tools_menu_item(obs_module_text("AddScene"),actionCurrent,nullptr);
  obs_frontend_add_tools_menu_item(obs_module_text("CreateScene"),actionSeparate,nullptr);
  obs_frontend_add_tools_menu_item(obs_module_text("Restart"),actionRestart,nullptr);
  obs_frontend_add_tools_menu_item(obs_module_text("Diagnostics"),actionDiagnostic,nullptr);
  obs_frontend_add_tools_menu_item(obs_module_text("Settings"),actionSettings,nullptr);
  obs_frontend_add_event_callback(frontendEvent,nullptr);return true;
}
void obs_module_unload(void) { if(plugin&&!plugin->closing)obs_frontend_remove_event_callback(frontendEvent,nullptr);delete plugin;plugin=nullptr; }
