import { Viewport } from "pixi-viewport";
import Map from "./map";
import helpers from "./helpers";
import textureService, { type TextureUrls } from "./texture";
import { Application, isWebGLSupported, Ticker } from "pixi.js";
import {
    CarrierTravelService,
    DEFAULT_SETTINGS,
    DistanceService,
    GameTypeService,
    type Location,
    PathfindingService,
    StarDataService,
    TechnologyService,
    type UserGameSettings,
} from "@solaris/common";
import type { Game, Star, Carrier, Player } from "./types/game";
import { DebugTools } from "./debugTools";
import type { EventBus } from "./eventBus";
import GameCommandEventBusEventNames from "./eventBusEventNames/gameCommand";
import MapCommandEventBusEventNames from "./eventBusEventNames/mapCommand";

export interface DrawingContext {
    getPlayerColour: (playerId: string) => string;
}

export type TooltipData = {
    player: Player;
    location: Location;
    offset: Location & { relative: boolean };
    detail: string[];
};

export interface TooltipService {
    getStar(game: Game, star: Star): TooltipData | undefined;
    getCarrier(game: Game, carrier: Carrier): TooltipData | undefined;
}

export interface Services {
    distanceService: DistanceService;
    pathfindingService: PathfindingService<string>;
    gameTypeService: GameTypeService;
    starDataService: StarDataService;
    tooltips: TooltipService;
    technologyService: TechnologyService;
    carrierTravelService: CarrierTravelService<string>;
}

export const createGameContainer = async (
    services: Services,
    drawingContext: DrawingContext,
    game: Game,
    userSettings: UserGameSettings | null,
    reportGameError: (err: string) => void,
    eventBus: EventBus,
    textureUrls: TextureUrls,
    container: HTMLElement,
) => {
    const settings: UserGameSettings = userSettings || DEFAULT_SETTINGS;
    const antialiasing = settings.map.antiAliasing === "enabled";

    const options = {
        resizeTo: container,
        backgroundColor: 0x000000, // black hexadecimal
        resolution: window.devicePixelRatio || 1,
        antialias: antialiasing,
        autoDensity: true,
    };

    const app = new Application();

    await app.init(options);

    await textureService.loadAssets(textureUrls);
    textureService.initialize(textureUrls);

    container.appendChild(app.canvas);

    app.queueResize();

    const gameContainer = new GameContainer(
        services,
        drawingContext,
        game,
        settings,
        reportGameError,
        eventBus,
        app,
    );

    app.renderer.on("resize", () => gameContainer.resize());

    return gameContainer;
};

export class GameContainer {
    services: Services;
    app: Application;
    map: Map;
    context: DrawingContext;
    viewport: Viewport;
    starFieldLeft: number = 0;
    starFieldRight: number = 0;
    starFieldTop: number = 0;
    starFieldBottom: number = 0;
    userSettings: UserGameSettings;
    game: Game;
    debugTools: DebugTools | undefined;
    eventBus: EventBus;
    unsubscribe: (() => void) | undefined;
    reportGameError: (err: string) => void;

    constructor(
        services: Services,
        drawingContext: DrawingContext,
        game: Game,
        userSettings: UserGameSettings,
        reportGameError: (err: string) => void,
        eventBus: EventBus,
        app: Application,
    ) {
        this.services = services;
        this.eventBus = eventBus;
        this.reportGameError = reportGameError;
        this.context = drawingContext;
        this.app = app;
        this.userSettings = userSettings;

        this.app.ticker.add(this.onTick.bind(this));
        this.app.ticker.maxFPS = 0;

        // create viewport
        this.viewport = new Viewport({
            screenWidth: window.innerWidth,
            screenHeight: window.innerHeight,

            // yolo
            worldWidth: Number.MAX_VALUE,
            worldHeight: Number.MAX_VALUE,

            stopPropagation: true,
            passiveWheel: true,

            disableOnContextMenu: true,
            events: this.app.renderer.events,
        });

        // add the viewport to the stage
        this.app.stage.addChild(this.viewport);
        this.game = game;

        // Add a new map to the viewport
        this.map = new Map(
            services,
            this.app,
            this.viewport,
            this.context,
            eventBus,
            this.game,
            userSettings,
        );
        this.viewport.addChild(this.map.container);

        this.subscribe();

        this._setupViewport();

        if (userSettings?.technical?.performanceMonitor === "enabled") {
            this.debugTools = new DebugTools(this.app, this.map);
        }
    }

    checkPerformance(): { webgl: boolean; performance: boolean } {
        const webgl = isWebGLSupported(false);
        const performance = isWebGLSupported(true);

        if (!webgl) {
            return {
                webgl,
                performance: false,
            };
        } else {
            return {
                webgl,
                performance,
            };
        }
    }

    subscribe() {
        const onGameReload = ({
            game,
            settings,
        }: {
            game: Game;
            settings: UserGameSettings;
        }) => this.reloadGame(game, settings);
        const onStarReload = ({ star }: { star: Star }) =>
            this._reloadStar(star);
        const onCarrierReload = ({ carrier }: { carrier: Carrier }) =>
            this._reloadCarrier(carrier);
        const onCarrierRemove = ({ carrier }: { carrier: Carrier }) =>
            this.map.undrawCarrier(carrier);
        const onFitGalaxy = ({ location }: { location?: Location }) =>
            this._fitGalaxy(location?.x, location?.y);
        const zoomIn = () => this._zoomIn();
        const zoomOut = () => this._zoomOut();

        this.eventBus.on(
            GameCommandEventBusEventNames.GameCommandReloadGame,
            onGameReload,
        );
        this.eventBus.on(
            GameCommandEventBusEventNames.GameCommandReloadStar,
            onStarReload,
        );
        this.eventBus.on(
            GameCommandEventBusEventNames.GameCommandReloadCarrier,
            onCarrierReload,
        );
        this.eventBus.on(
            GameCommandEventBusEventNames.GameCommandRemoveCarrier,
            onCarrierRemove,
        );
        this.eventBus.on(
            MapCommandEventBusEventNames.MapCommandFitGalaxy,
            onFitGalaxy,
        );
        this.eventBus.on(MapCommandEventBusEventNames.MapCommandZoomIn, zoomIn);
        this.eventBus.on(
            MapCommandEventBusEventNames.MapCommandZoomOut,
            zoomOut,
        );

        this.unsubscribe = () => {
            this.eventBus.off(
                GameCommandEventBusEventNames.GameCommandReloadGame,
                onGameReload,
            );
            this.eventBus.off(
                GameCommandEventBusEventNames.GameCommandReloadStar,
                onStarReload,
            );
            this.eventBus.off(
                GameCommandEventBusEventNames.GameCommandReloadCarrier,
                onCarrierReload,
            );
            this.eventBus.off(
                GameCommandEventBusEventNames.GameCommandRemoveCarrier,
                onCarrierRemove,
            );
            this.eventBus.off(
                MapCommandEventBusEventNames.MapCommandFitGalaxy,
                onFitGalaxy,
            );
            this.eventBus.off(
                MapCommandEventBusEventNames.MapCommandZoomIn,
                zoomIn,
            );
            this.eventBus.off(
                MapCommandEventBusEventNames.MapCommandZoomOut,
                zoomOut,
            );
        };
    }

    destroy() {
        console.warn("Destroying game container");

        if (this.unsubscribe) {
            this.unsubscribe();
            this.unsubscribe = undefined;
        }

        this.map.destroy();
        this.viewport.destroy();
        this.app.destroy(false, {
            children: true,
        });
    }

    _zoomIn() {
        this.viewport.zoomPercent(0.5, true);
    }

    _zoomOut() {
        this.viewport.zoomPercent(-0.3, true);
    }

    _setupViewport() {
        this._updateStarFieldBounds();

        // activate plugins
        this.viewport
            .drag()
            .pinch()
            .wheel({
                // percent: 2,
                smooth: 5,
            })
            .decelerate({ friction: 0.9 })
            .clampZoom(this._calculateZoomScales());

        this.viewport.on("zoomed-end", this.map.onZoomed.bind(this.map));
        this.viewport.on(
            "pointerdown",
            this.map.onViewportPointerDown.bind(this.map),
        );
    }

    // Computes the bounding box of the whole map from the actual star and
    // carrier locations. Star coordinates carry no guarantee about where the
    // galaxy sits (it may be offset from the origin), so everything is
    // derived from min/max locations only.
    _updateStarFieldBounds() {
        const game = this.game;

        let minX = helpers.calculateMinStarX(game);
        let minY = helpers.calculateMinStarY(game);
        let maxX = helpers.calculateMaxStarX(game);
        let maxY = helpers.calculateMaxStarY(game);

        // only use carrier bounds if carriers exist
        if (game.galaxy.carriers.length) {
            minX = Math.min(minX, helpers.calculateMinCarrierX(game));
            minY = Math.min(minY, helpers.calculateMinCarrierY(game));
            maxX = Math.max(maxX, helpers.calculateMaxCarrierX(game));
            maxY = Math.max(maxY, helpers.calculateMaxCarrierY(game));
        }

        this.starFieldLeft = minX - 1500;
        this.starFieldRight = maxX + 1500;
        this.starFieldTop = minY - 750;
        this.starFieldBottom = maxY + 750;
    }

    get starFieldSpanX() {
        return this.starFieldRight - this.starFieldLeft;
    }

    get starFieldSpanY() {
        return this.starFieldBottom - this.starFieldTop;
    }

    _calculateZoomScales() {
        return {
            minScale: Math.min(
                this.viewport.screenWidth / this.starFieldSpanX,
                this.viewport.screenHeight / this.starFieldSpanY,
            ),
            maxScale: Math.min(
                this.viewport.screenWidth / 50,
                this.viewport.screenHeight / 50,
            ),
        };
    }

    _updateClampZoom() {
        const clampZoom = this.viewport.plugins.get("clamp-zoom");

        if (clampZoom) {
            const { minScale, maxScale } = this._calculateZoomScales();
            clampZoom.options.minScale = minScale;
            clampZoom.options.maxScale = maxScale;
            clampZoom.clamp();
        }
    }

    draw() {
        this.map.draw();

        if (this.debugTools) {
            this.debugTools.draw();
        }
    }

    reloadGame(game: Game, userSettings: UserGameSettings) {
        this.game = game;
        this.userSettings = userSettings;

        if (
            userSettings?.technical?.performanceMonitor === "enabled" &&
            !this.debugTools
        ) {
            this.debugTools = new DebugTools(this.app!, this.map!);
            this.debugTools.draw();
        } else if (this.debugTools) {
            this.debugTools.destroy();
            this.debugTools = undefined;
        }

        this.map.reloadGame(game, userSettings);

        this._updateStarFieldBounds();
        this._updateClampZoom();
    }

    _reloadStar(star: Star) {
        const starObject = this.map.setupStar(
            this.game,
            this.userSettings,
            star,
        );
        this.map.drawStar(starObject);
    }

    _reloadCarrier(carrier: Carrier) {
        const carrierObject = this.map.setupCarrier(
            this.game,
            this.userSettings,
            carrier,
        );
        carrierObject._updateVisibility();
        this.map.drawCarrier(carrierObject);
    }

    onTick(ticker: Ticker) {
        this.map.onTick(ticker.deltaTime);
    }

    _fitGalaxy(x: number | undefined, y: number | undefined) {
        this._updateStarFieldBounds();

        this.viewport.moveCenter(
            x ?? helpers.calculateGalaxyCenterX(this.game),
            y ?? helpers.calculateGalaxyCenterY(this.game),
        );

        this.viewport.fit(true, this.starFieldSpanX, this.starFieldSpanY);
    }

    resize() {
        this.viewport.resize(
            this.app.renderer.width,
            this.app.renderer.height,
            Number.MAX_VALUE,
            Number.MAX_VALUE,
        );

        this._updateClampZoom();
    }
}
