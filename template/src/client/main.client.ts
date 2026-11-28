import { AdminConsoleController } from "./controllers/AdminConsoleController";
import { DataController } from "./controllers/DataController";
import { HudController } from "./controllers/HudController";
import { NotificationController } from "./controllers/NotificationController";

/**
 * Point d'entrée client. Chaque système d'interface/gameplay côté joueur
 * est un "controller" dans ./controllers, démarré ici.
 */
NotificationController.start();
DataController.start();
HudController.start();
AdminConsoleController.start();
