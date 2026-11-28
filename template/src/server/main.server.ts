import { createAllRemotes } from "shared/remotes";
import { AdminService } from "./services/AdminService";
import { MonetizationService } from "./services/MonetizationService";
import { PlayerDataService } from "./services/PlayerDataService";

/**
 * Point d'entrée serveur. Chaque système du jeu est un "service" dans ./services,
 * démarré ici dans l'ordre.
 */
createAllRemotes();
PlayerDataService.start();
MonetizationService.start();
AdminService.start();

print("[__NAME__] Serveur prêt");
