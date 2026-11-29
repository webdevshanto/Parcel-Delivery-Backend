"use strict";
var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.default = handler;
const app_1 = __importDefault(require("./app"));
const database_1 = require("./app/config/database");
const seedSuperAdmin_1 = require("./app/utils/seedSuperAdmin");
let seedPromise;
const initialize = () => __awaiter(void 0, void 0, void 0, function* () {
    yield (0, database_1.connectToDatabase)();
    if (!seedPromise) {
        seedPromise = (0, seedSuperAdmin_1.seedSuperAdmin)().catch((error) => {
            seedPromise = undefined;
            throw error;
        });
    }
    yield seedPromise;
});
function handler(req, res) {
    return __awaiter(this, void 0, void 0, function* () {
        const path = req.url ? req.url.split("?")[0] : "/";
        if (path.startsWith("/api/v1")) {
            yield initialize();
        }
        else if (path === "/ready" || path === "/health") {
            yield (0, database_1.connectToDatabase)();
        }
        (0, app_1.default)(req, res);
    });
}
