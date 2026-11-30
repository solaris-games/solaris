import * as PIXI from "pixi.js";
import helpers from "./helpers";
import type { Map as GameMap } from "./map";
import {
    type UserGameSettings,
    type MapObject as MapObjectData,
    type Location,
    DistanceService,
} from "@solaris/common";
import type { Game, Carrier as CarrierData, Star } from "./types/game";
import type Carrier from "./carrier";
import type { MapObject } from "./mapObject";
import { Viewport } from "pixi-viewport";

interface GraphicsWithChunk extends PIXI.Graphics {
    chunk: PIXI.Container;
}

export type LoopedPath = {
    id: string;
    carriers: CarrierData[];
    graphics: GraphicsWithChunk;
};

export class PathManager {
    distanceService: DistanceService;
    map: GameMap;
    zoomPercent: number;
    container: PIXI.Container;
    chunkSize: number;
    game: Game;
    userSettings: UserGameSettings;
    loopedPaths: Map<string, LoopedPath> = new Map();
    paths: Map<string, GraphicsWithChunk> = new Map();
    pathCounters: Map<string, number> = new Map();
    highlightedPaths: Map<string, GraphicsWithChunk> = new Map();
    highlightedContainer: PIXI.Container;
    chunklessContainer: PIXI.Container;
    chunksContainer: PIXI.Container;
    firstChunkX: number = 0;
    firstChunkY: number = 0;
    lastChunkX: number = 0;
    lastChunkY: number = 0;
    chunksXlen: number = 0;
    chunksYlen: number = 0;
    chunks: PIXI.Container[][] = [];

    constructor(
        distanceService: DistanceService,
        game: Game,
        userSettings: UserGameSettings,
        map: GameMap,
    ) {
        this.distanceService = distanceService;
        this.map = map;
        this.game = game;
        this.userSettings = userSettings;

        this.zoomPercent = 100;

        this.container = new PIXI.Container();

        this.chunkSize = 512.0;

        this.chunksContainer = new PIXI.Container();
        this.chunklessContainer = new PIXI.Container();
        this.highlightedContainer = new PIXI.Container();
        this.container.addChild(this.chunklessContainer);
        this.container.addChild(this.chunksContainer);
        this.container.addChild(this.highlightedContainer);

        this.update(game, userSettings);
    }

    update(game: Game, userSettings: UserGameSettings) {
        this.game = game;
        this.userSettings = userSettings;

        this.loopedPaths = new Map();
        this.paths = new Map();
        this.pathCounters = new Map();
        this.highlightedPaths = new Map();
        this.chunksContainer.removeChildren();
        this.chunklessContainer.removeChildren();
        this.highlightedContainer.removeChildren();

        const minX = helpers.calculateMinStarX(this.game);
        const minY = helpers.calculateMinStarY(this.game);
        const maxX = helpers.calculateMaxStarX(this.game);
        const maxY = helpers.calculateMaxStarY(this.game);

        this.firstChunkX = Math.floor(minX / this.chunkSize);
        this.firstChunkY = Math.floor(minY / this.chunkSize);
        this.lastChunkX = Math.floor(maxX / this.chunkSize);
        this.lastChunkY = Math.floor(maxY / this.chunkSize);

        this.chunksXlen = this.lastChunkX - this.firstChunkX + 1;
        this.chunksYlen = this.lastChunkY - this.firstChunkY + 1;

        this.chunks = Array(this.chunksXlen);
        for (let x = 0; x < this.chunksXlen; x += 1) {
            this.chunks[x] = Array(this.chunksYlen);
            for (let y = 0; y < this.chunksYlen; y += 1) {
                this.chunks[x][y] = new PIXI.Container();
                this.chunksContainer.addChild(this.chunks[x][y]);
            }
        }
    }

    addLoopedPath(
        objectA: MapObjectData<string>,
        objectB: MapObjectData<string>,
        carrierMapObject: Carrier,
    ) {
        const objectAlpha =
            helpers.calculateDepthModifiers(this.userSettings, [
                objectA._id,
                objectB._id,
            ]) / 2;

        const mapObjects =
            objectA._id > objectB._id ? [objectA, objectB] : [objectB, objectA];
        const pathID = mapObjects[0]._id + mapObjects[1]._id;

        let path = this.loopedPaths.get(pathID);
        if (!path) {
            path = {
                id: pathID,
                carriers: [],
                graphics: this._createLoopedPathGraphics(
                    mapObjects[0],
                    mapObjects[1],
                    carrierMapObject.colour!,
                ),
            };
            this.loopedPaths.set(pathID, path);
        }
        if (!this._pathContainsCarrier(carrierMapObject, path)) {
            path.carriers.push(carrierMapObject.data);
        }

        path.graphics.alpha = objectAlpha + path.carriers.length * 0.1;
    }

    removeLoopedPath(
        objectA: MapObjectData<string>,
        objectB: MapObjectData<string>,
        carrier: CarrierData,
    ) {
        const path = this.loopedPaths.get(this._pathID(objectA, objectB));
        if (!path) {
            return;
        }

        const carrierIndex = path.carriers.indexOf(carrier);
        if (carrierIndex >= 0) {
            path.carriers.splice(carrierIndex, 1);
        }
        path.graphics.alpha =
            helpers.calculateDepthModifier(this.userSettings, carrier._id) / 2 +
            path.carriers.length * 0.1;
        if (path.carriers.length === 0) {
            this._detachGraphics(path.graphics);
            this.loopedPaths.delete(path.id);
        }
    }

    addPath(
        sourceCarrier: Carrier,
        mapObject1: MapObjectData<string>,
        mapObject2: MapObjectData<string>,
        loopStyle: boolean,
        colour: string,
    ): string {
        const pathWidth = 0.5 * this.userSettings!.map.carrierPathWidth;
        const objectAlpha =
            helpers.calculateDepthModifier(this.userSettings, mapObject1._id) *
            0.5;
        const lineAlpha = loopStyle ? objectAlpha * 0.5 : objectAlpha;
        const lineWidth = pathWidth;
        let path: GraphicsWithChunk;
        if (loopStyle) {
            path = this._createLoopedPathGraphics(
                mapObject1,
                mapObject2,
                colour,
            );
        } else {
            path = this._createSolidPathGraphics(
                lineWidth,
                mapObject1,
                mapObject2,
                colour,
            );
        }
        path.alpha = lineAlpha;

        const carrierID = sourceCarrier.data._id;
        const counter = (this.pathCounters.get(carrierID) ?? 0) + 1;
        this.pathCounters.set(carrierID, counter);
        const pathID = `${carrierID}:${this._pathID(mapObject1, mapObject2)}:${counter}`;
        this.paths.set(pathID, path);
        return pathID;
    }

    removePath(pathID: string) {
        const path = this.paths.get(pathID);
        if (!path) {
            return;
        }

        this._detachGraphics(path);
        this.paths.delete(pathID);
    }

    addHighlightedPath(carrier: CarrierData): string {
        const pathID = carrier._id;
        if (this.highlightedPaths.has(pathID)) {
            this.removeHighlightedPath(pathID);
        }

        if (!carrier.waypoints.length) {
            return pathID;
        }

        // Draw a line from the carrier's location to each destination
        // along the waypoints.
        const graphics = new PIXI.Graphics() as GraphicsWithChunk;
        graphics.moveTo(carrier.location.x, carrier.location.y);
        for (const waypoint of carrier.waypoints) {
            const star = this.game.galaxy.stars.find(
                (s) => s._id === waypoint.destination,
            );
            if (!star) {
                break;
            }
            graphics.lineTo(star.location.x, star.location.y);
        }
        graphics.stroke({
            width: 1,
            color: 0xffffff,
            alpha: 0.8,
        });

        graphics.chunk = this.highlightedContainer;
        this.highlightedContainer.addChild(graphics);
        this.highlightedPaths.set(pathID, graphics);
        return pathID;
    }

    removeHighlightedPath(pathID: string) {
        const path = this.highlightedPaths.get(pathID);
        if (!path) {
            return;
        }

        this._detachGraphics(path);
        this.highlightedPaths.delete(pathID);
    }

    removeAllHighlightedPaths() {
        for (const pathID of this.highlightedPaths.keys()) {
            this.removeHighlightedPath(pathID);
        }
    }

    _addPathToChunk(
        pathGraphics: GraphicsWithChunk,
        locA: Location,
        locB: Location,
    ) {
        const chunkXA = Math.floor(locA.x / this.chunkSize);
        const chunkYA = Math.floor(locA.y / this.chunkSize);
        const chunkXB = Math.floor(locB.x / this.chunkSize);
        const chunkYB = Math.floor(locB.y / this.chunkSize);

        if (chunkXA === chunkXB && chunkYA === chunkYB) {
            const ix = chunkXA - this.firstChunkX;
            const iy = chunkYA - this.firstChunkY;

            this.chunks[ix][iy].addChild(pathGraphics);
            pathGraphics.chunk = this.chunks[ix][iy];
        } else {
            this.chunklessContainer!.addChild(pathGraphics);
        }
        this._updatePathScale(pathGraphics);
    }

    _placePath(path: GraphicsWithChunk, pointA: Location, pointB: Location) {
        path.rotation = Math.atan2(pointB.y - pointA.y, pointB.x - pointA.x);
        path.position = pointA;

        this._addPathToChunk(path, pointA, pointB);
        return path;
    }

    _detachGraphics(path: GraphicsWithChunk) {
        if (path.chunk) {
            path.chunk.removeChild(path);
        } else {
            this.chunklessContainer.removeChild(path);
        }
    }

    onTick(zoomPercent: number, viewport: Viewport, zoomChanging: boolean) {
        this._setScale(zoomPercent, viewport, zoomChanging);
        this.zoomPercent = zoomPercent;
    }

    _setScale(zoomPercent: number, viewport: Viewport, zoomChanging: boolean) {
        const yscale = this._calculateYScale(zoomPercent);

        if (zoomChanging) {
            for (let path of this.chunklessContainer!.children) {
                path.scale.y = yscale;
            }
        }

        //chunk culling
        const firstX = Math.floor(viewport.left / this.chunkSize);
        const firstY = Math.floor(viewport.top / this.chunkSize);

        const lastX = Math.floor(viewport.right / this.chunkSize);
        const lastY = Math.floor(viewport.bottom / this.chunkSize);

        for (let ix = 0; ix < this.chunksXlen; ix += 1) {
            for (let iy = 0; iy < this.chunksYlen; iy += 1) {
                if (
                    ix >= firstX - this.firstChunkX &&
                    ix <= lastX - this.firstChunkX &&
                    iy >= firstY - this.firstChunkY &&
                    iy <= lastY - this.firstChunkY
                ) {
                    if (!this.chunks[ix][iy].visible) {
                        this.chunks[ix][iy].visible = true;
                        for (let path of this.chunks[ix][iy].children) {
                            path.scale.y = yscale;
                        }
                    } else {
                        if (zoomChanging) {
                            for (let path of this.chunks[ix][iy].children) {
                                path.scale.y = yscale;
                            }
                        }
                    }
                } else {
                    this.chunks[ix][iy].visible = false;
                }
            }
        }
    }

    _updatePathScale(path: GraphicsWithChunk) {
        path.scale.y = this._calculateYScale(this.zoomPercent);
    }

    _calculateYScale(zoomPercent: number) {
        const mapSettings = this.userSettings.map;
        if (mapSettings.objectsScaling != "clamped") {
            return 1;
        }

        const currentScale = zoomPercent / 100;
        const minScale = mapSettings.objectsMinimumScale / 4.0;
        const maxScale = mapSettings.objectsMaximumScale / 4.0;
        if (currentScale < minScale) {
            return (1 / currentScale) * minScale;
        }
        if (currentScale > maxScale) {
            return (1 / currentScale) * maxScale;
        }
        return 1;
    }

    _createLoopedPathGraphics(
        objectA: MapObjectData<string>,
        objectB: MapObjectData<string>,
        pathColour: string,
    ) {
        const PATH_WIDTH = 0.5 * this.userSettings!.map.carrierPathWidth;
        const lineWidth = PATH_WIDTH;

        if (this.userSettings!.map.carrierLoopStyle == "solid") {
            return this._createSolidPathGraphics(
                lineWidth / 3.0,
                objectA,
                objectB,
                pathColour,
            );
        } else {
            return this._createDashedPathGraphics(
                lineWidth,
                objectA,
                objectB,
                pathColour,
            );
        }
    }

    _fillSegment(
        path: PIXI.Graphics,
        x0: number,
        x1: number,
        lineWidth: number,
        pathColour: string,
    ) {
        path.moveTo(x0, lineWidth);
        path.lineTo(x0, -lineWidth);
        path.lineTo(x1, -lineWidth);
        path.lineTo(x1, lineWidth);
        path.fill({
            color: pathColour,
        });
    }

    _createDashedPathGraphics(
        lineWidth: number,
        objectA: MapObjectData<string>,
        objectB: MapObjectData<string>,
        pathColour: string,
    ) {
        const pointA = objectA.location;
        const pointB = objectB.location;
        const DASH_LENGTH = Math.min(
            Math.max(1, this.userSettings!.map.carrierPathDashLength),
            16,
        );
        const VOID_LENGTH = DASH_LENGTH / 2.0;
        const COMBINED_LENGTH = DASH_LENGTH + VOID_LENGTH;

        const pathLength = this.distanceService.getDistanceBetweenLocations(
            pointA,
            pointB,
        );

        const dashCount = Math.floor(pathLength / COMBINED_LENGTH);
        const endpointsLength = pathLength - dashCount * COMBINED_LENGTH;

        const initialX = endpointsLength / 2.0 + VOID_LENGTH / 2.0;
        const path = new PIXI.Graphics() as GraphicsWithChunk;

        // Start cap, from the origin to the first dash.
        this._fillSegment(
            path,
            0,
            Math.max(initialX - VOID_LENGTH, 0),
            lineWidth,
            pathColour,
        );

        for (let i = 0; i < dashCount; i += 1) {
            const dashStart = initialX + i * COMBINED_LENGTH;
            this._fillSegment(
                path,
                dashStart,
                dashStart + DASH_LENGTH,
                lineWidth,
                pathColour,
            );
        }

        // End cap, from the last dash to the end of the path.
        const endStart = Math.min(
            initialX + dashCount * COMBINED_LENGTH,
            pathLength,
        );
        this._fillSegment(path, endStart, pathLength, lineWidth, pathColour);

        return this._placePath(path, pointA, pointB);
    }

    _createSolidPathGraphics(
        lineWidth: number,
        objectA: MapObjectData<string>,
        objectB: MapObjectData<string>,
        pathColour: string,
    ) {
        const pointA = objectA.location;
        const pointB = objectB.location;
        const pathLength = this.distanceService.getDistanceBetweenLocations(
            pointA,
            pointB,
        );

        const path = new PIXI.Graphics() as GraphicsWithChunk;
        this._fillSegment(path, 0, pathLength, lineWidth, pathColour);
        return this._placePath(path, pointA, pointB);
    }

    _pathContainsCarrier(carrierMapObject: MapObject, path: LoopedPath) {
        return path.carriers.find((c) => c._id === carrierMapObject.data._id);
    }

    _pathID(objectA: MapObjectData<string>, objectB: MapObjectData<string>) {
        return objectA._id > objectB._id
            ? objectA._id + objectB._id
            : objectB._id + objectA._id;
    }
}

export default PathManager;
