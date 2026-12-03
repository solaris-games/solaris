import * as PIXI from "pixi.js";
import helpers from "./helpers";
import type { Map as GameMap } from "./map";
import {
    CarrierTravelService,
    DistanceService,
    StarDataService,
    type Location,
    type MapObject as MapObjectData,
    type UserGameSettings,
} from "@solaris/common";
import type { Carrier as CarrierData, Game } from "./types/game";
import type Carrier from "./carrier";
import type { MapObject } from "./mapObject";
import { Viewport } from "pixi-viewport";

interface GraphicsWithChunk extends PIXI.Graphics {
    chunk: PIXI.Container;
}

type PathBase = {
    id: string;
    playerID: string;
    colour: string;
    baseAlpha: number;
    carriers: CarrierData[];
    graphics: GraphicsWithChunk;
};

type SegmentPath = PathBase & {
    style: "normal" | "looped";
    pointA: Location;
    pointB: Location;
    carrierDirections: Map<string, boolean>;
};

type HighlightedPath = PathBase & {
    style: "highlighted";
    points: Location[];
};

type Path = SegmentPath | HighlightedPath;

export class PathManager {
    distanceService: DistanceService;
    starDataService: StarDataService;
    carrierTravelService: CarrierTravelService<string>;
    map: GameMap;
    zoomPercent: number;
    container: PIXI.Container;
    chunkSize: number;
    game: Game;
    userSettings: UserGameSettings;
    paths: Map<string, Path> = new Map();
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
        starDataService: StarDataService,
        carrierTravelService: CarrierTravelService<string>,
        game: Game,
        userSettings: UserGameSettings,
        map: GameMap,
    ) {
        this.distanceService = distanceService;
        this.starDataService = starDataService;
        this.carrierTravelService = carrierTravelService;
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

        this.paths = new Map();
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

    addPath(
        sourceCarrier: Carrier,
        objectA: MapObjectData<string>,
        objectB: MapObjectData<string>,
        loopStyle: boolean,
    ): string {
        const mapObjects =
            objectA._id > objectB._id ? [objectA, objectB] : [objectB, objectA];
        const playerID =
            sourceCarrier.data.ownedByPlayerId ?? sourceCarrier.data._id;
        const style: SegmentPath["style"] = loopStyle ? "looped" : "normal";
        const pathID = `${this._pathID(objectA, objectB)}:${style}:${playerID}`;
        const pointA = mapObjects[0].location;
        const pointB = mapObjects[1].location;

        // pointA is always the endpoint with the larger _id
        const forward = objectA._id > objectB._id;

        let path = this.paths.get(pathID);
        if (!path) {
            path = {
                id: pathID,
                style,
                playerID,
                colour: sourceCarrier.colour!,
                baseAlpha:
                    helpers.calculateDepthModifiers(this.userSettings, [
                        mapObjects[0]._id,
                        mapObjects[1]._id,
                    ]) / 2,
                carriers: [],
                pointA,
                pointB,
                carrierDirections: new Map(),
                graphics: this._createSegmentPathGraphics(
                    pointA,
                    pointB,
                    style,
                    sourceCarrier.colour!,
                ),
            };
            this.paths.set(pathID, path);
        }
        if (!this._pathContainsCarrier(sourceCarrier, path)) {
            path.carriers.push(sourceCarrier.data);
        }
        if (path.style !== "highlighted") {
            path.carrierDirections.set(sourceCarrier.data._id, forward);
        }

        this._updatePath(path);
        return pathID;
    }

    removePath(pathID: string, carrier: CarrierData) {
        const path = this.paths.get(pathID);
        if (!path) {
            return;
        }

        const carrierIndex = path.carriers.indexOf(carrier);
        if (carrierIndex >= 0) {
            path.carriers.splice(carrierIndex, 1);
        }
        if (path.style !== "highlighted") {
            path.carrierDirections.delete(carrier._id);
        }
        if (path.carriers.length === 0) {
            this._detachGraphics(path.graphics);
            this.paths.delete(pathID);
        } else {
            this._updatePath(path);
        }
    }

    _updatePath(path: Path) {
        if (path.style === "highlighted") {
            this._drawHighlightedPathGeometry(
                path.graphics,
                path.points,
                path.colour,
                path.carriers[0],
            );
            path.graphics.alpha = 1.0;
        } else {
            this._drawSegmentPathGeometry(
                path.graphics,
                path.pointA,
                path.pointB,
                path.style,
                path.colour,
                path.carrierDirections,
            );
            path.graphics.alpha = Math.max(
                0.4,
                path.baseAlpha + path.carriers.length * 0.1,
            );
        }
    }

    addHighlightedPath(carrier: CarrierData): string {
        const pathID = `highlighted:${carrier._id}`;
        if (this.paths.has(pathID)) {
            this.removeHighlightedPath(pathID);
        }

        const points: Location[] = [{ ...carrier.location }];
        for (const waypoint of carrier.waypoints) {
            const star = this.game.galaxy.stars.find(
                (s) => s._id === waypoint.destination,
            );
            if (!star) {
                break;
            }
            points.push(star.location);
        }

        if (points.length < 2) {
            return pathID;
        }

        const path: Path = {
            id: pathID,
            style: "highlighted",
            playerID: carrier.ownedByPlayerId ?? carrier._id,
            colour: "#ffffff",
            baseAlpha: 1.0,
            carriers: [carrier],
            points,
            graphics: this._createHighlightedPathGraphics(points, "#ffffff"),
        };
        this.paths.set(pathID, path);
        this._updatePath(path);
        return pathID;
    }

    removeHighlightedPath(pathID: string) {
        const path = this.paths.get(pathID);
        if (!path) {
            return;
        }

        this._detachGraphics(path.graphics);
        this.paths.delete(pathID);
    }

    removeAllHighlightedPaths() {
        for (const [pathID, path] of this.paths) {
            if (path.style === "highlighted") {
                this._detachGraphics(path.graphics);
                this.paths.delete(pathID);
            }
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

        // keep highlighted path tick marker labels at a constant screen size
        const labelScale = 100 / zoomPercent;
        for (const path of this.highlightedContainer.children) {
            for (const label of path.children) {
                label.scale.set(labelScale);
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

    _createSegmentPathGraphics(
        pointA: Location,
        pointB: Location,
        style: SegmentPath["style"],
        pathColour: string,
    ) {
        const path = new PIXI.Graphics() as GraphicsWithChunk;
        this._drawSegmentPathGeometry(path, pointA, pointB, style, pathColour);
        this._placePath(path, pointA, pointB);
        return path;
    }

    _createHighlightedPathGraphics(points: Location[], pathColour: string) {
        const path = new PIXI.Graphics() as GraphicsWithChunk;
        this._drawHighlightedPathGeometry(path, points, pathColour);
        // there is only one highlight usually so no need to do chunking
        path.chunk = this.highlightedContainer;
        this.highlightedContainer.addChild(path);
        return path;
    }

    _drawSegmentPathGeometry(
        path: PIXI.Graphics,
        pointA: Location,
        pointB: Location,
        style: SegmentPath["style"],
        pathColour: string,
        carrierDirections?: Map<string, boolean>,
    ) {
        path.clear();

        const pathLength = this.distanceService.getDistanceBetweenLocations(
            pointA,
            pointB,
        );
        const lineWidth = 0.5 * this.userSettings!.map.carrierPathWidth;

        if (style === "normal") {
            this._fillSegment(path, 0, pathLength, lineWidth, pathColour);
        } else if (this.userSettings!.map.carrierLoopStyle == "solid") {
            this._fillSegment(path, 0, pathLength, lineWidth / 3.0, pathColour);
        } else {
            this._drawDashedSegments(path, pathLength, lineWidth, pathColour);
        }

        if (
            this.userSettings!.map.carrierDirectionIndicator === "always" &&
            carrierDirections
        ) {
            this._drawSegmentDirectionIndicators(
                path,
                pathLength,
                lineWidth,
                carrierDirections,
                pathColour,
            );
        }
    }

    _drawSegmentDirectionIndicators(
        path: PIXI.Graphics,
        pathLength: number,
        lineWidth: number,
        carrierDirections: Map<string, boolean>,
        pathColour: string,
    ) {
        let hasForward = false;
        let hasReverse = false;
        for (const forward of carrierDirections.values()) {
            if (forward) {
                hasForward = true;
            } else {
                hasReverse = true;
            }
        }

        const tipLength = Math.max(4, lineWidth * 4);

        if (hasForward) {
            this._drawTriangleTip(
                path,
                { x: (pathLength * 2) / 3, y: 0 },
                0,
                pathColour,
                tipLength,
                true,
            );
        }
        if (hasReverse) {
            const x = hasForward ? pathLength / 3 : (pathLength * 2) / 3;
            this._drawTriangleTip(
                path,
                { x, y: 0 },
                Math.PI,
                pathColour,
                tipLength,
                true,
            );
        }
    }

    _drawHighlightedPathGeometry(
        path: PIXI.Graphics,
        points: Location[],
        pathColour: string,
        carrier?: CarrierData,
    ) {
        path.clear();
        // remove tick marker labels from the previous draw
        path.removeChildren();

        path.moveTo(points[0].x, points[0].y);
        for (let i = 1; i < points.length; i += 1) {
            path.lineTo(points[i].x, points[i].y);
        }
        path.stroke({
            width: 1,
            color: pathColour,
            alpha: 1.0,
        });
        if (
            this.userSettings.map.carrierDirectionIndicator === "highlighted" ||
            this.userSettings.map.carrierDirectionIndicator === "always"
        ) {
            this._drawDirectionIndicator(path, points, pathColour);
        }
        if (
            this.userSettings.map.highlightedPathTickMarkers === "enabled" &&
            carrier
        ) {
            this._drawTickMarkers(path, points, carrier, pathColour);
        }
    }

    _drawTickMarkers(
        path: PIXI.Graphics,
        points: Location[],
        carrier: CarrierData,
        pathColour: string,
    ) {
        if (!carrier.waypoints.length || points.length < 2) {
            return;
        }

        const player = this.game.galaxy.players.find(
            (p) => p._id === carrier.ownedByPlayerId,
        );
        if (!player) {
            return;
        }

        const MARKER_HALF_LENGTH = 3;
        const textStyle = new PIXI.TextStyle({
            fill: pathColour,
            fontSize: 14,
        });

        let tick = 0;

        for (let i = 0; i < points.length - 1; i += 1) {
            const waypoint = carrier.waypoints[i];
            if (!waypoint) {
                break;
            }
            const sourceStar = this.game.galaxy.stars.find(
                (s) => s._id === waypoint.source,
            );
            const destinationStar = this.game.galaxy.stars.find(
                (s) => s._id === waypoint.destination,
            );
            if (!sourceStar || !destinationStar) {
                break;
            }

            const from = points[i];
            const to = points[i + 1];
            const segmentLength =
                this.distanceService.getDistanceBetweenLocations(from, to);
            const angle = Math.atan2(to.y - from.y, to.x - from.x);

            // travel speed can differ per segment (warp gates, wormholes, specialists)
            const instantSpeed = this.starDataService.isStarPairWormHole(
                sourceStar,
                destinationStar,
            );

            let ticksInSegment: number;
            let distancePerTick: number | null = null;
            if (instantSpeed) {
                ticksInSegment = 1;
            } else {
                const warpSpeed =
                    this.carrierTravelService.canTravelAtWarpSpeed(
                        this.game,
                        player,
                        carrier,
                        sourceStar,
                        destinationStar,
                    );
                distancePerTick =
                    this.carrierTravelService.getCarrierDistancePerTick(
                        this.game,
                        carrier,
                        warpSpeed,
                        false,
                    );
                ticksInSegment = distancePerTick
                    ? Math.ceil(segmentLength / distancePerTick)
                    : 0;
            }

            if (distancePerTick && distancePerTick > 0) {
                for (let k = 1; k * distancePerTick < segmentLength; k += 1) {
                    const d = k * distancePerTick;
                    this._drawTickMarker(
                        path,
                        {
                            x: from.x + Math.cos(angle) * d,
                            y: from.y + Math.sin(angle) * d,
                        },
                        angle,
                        tick + k,
                        pathColour,
                        MARKER_HALF_LENGTH,
                        textStyle,
                    );
                }
            }

            // marker at the end of the segment (arrival tick)
            this._drawTickMarker(
                path,
                to,
                angle,
                tick + ticksInSegment,
                pathColour,
                MARKER_HALF_LENGTH,
                textStyle,
            );

            tick += ticksInSegment + (waypoint.delayTicks ?? 0);
        }
    }

    _drawTickMarker(
        path: PIXI.Graphics,
        location: Location,
        angle: number,
        tickNumber: number,
        pathColour: string,
        markerHalfLength: number,
        textStyle: PIXI.TextStyle,
    ) {
        const perpX = -Math.sin(angle) * markerHalfLength;
        const perpY = Math.cos(angle) * markerHalfLength;

        path.moveTo(location.x + perpX, location.y + perpY);
        path.lineTo(location.x - perpX, location.y - perpY);
        path.stroke({
            width: 1,
            color: pathColour,
            alpha: 1.0,
        });

        const label = new PIXI.Text({
            text: tickNumber.toString(),
            style: textStyle,
        });
        label.anchor.set(0.5, 0);
        // render the text texture at high resolution and counter-scale
        // against the viewport zoom so the label stays sharp and readable
        label.resolution = 8;
        label.scale.set(100 / this.zoomPercent);
        label.position.set(location.x + perpX * 2.5, location.y + perpY * 2.5);
        path.addChild(label);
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

    _drawDashedSegments(
        path: PIXI.Graphics,
        pathLength: number,
        lineWidth: number,
        pathColour: string,
    ) {
        const DASH_LENGTH = Math.min(
            Math.max(1, this.userSettings!.map.carrierPathDashLength),
            16,
        );
        const VOID_LENGTH = DASH_LENGTH / 2.0;
        const COMBINED_LENGTH = DASH_LENGTH + VOID_LENGTH;

        const dashCount = Math.floor(pathLength / COMBINED_LENGTH);
        const endpointsLength = pathLength - dashCount * COMBINED_LENGTH;

        const initialX = endpointsLength / 2.0 + VOID_LENGTH / 2.0;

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
    }

    _drawDirectionIndicator(
        path: PIXI.Graphics,
        points: Location[],
        pathColour: string,
    ) {
        for (let i = 1; i < points.length; i += 1) {
            const from = points[i - 1];
            const to = points[i];
            const angle = Math.atan2(to.y - from.y, to.x - from.x);

            // place at 2/3 of the segment
            const location = {
                x: from.x + (to.x - from.x) * (2 / 3),
                y: from.y + (to.y - from.y) * (2 / 3),
            };

            this._drawTriangleTip(path, location, angle, pathColour);
        }
    }

    _drawTriangleTip(
        path: PIXI.Graphics,
        location: Location,
        angle: number,
        pathColour: string,
        tipLength: number = 4,
        hollow: boolean = false,
    ) {
        const halfWidth = tipLength * 0.75;

        const tipX = location.x + tipLength * Math.cos(angle);
        const tipY = location.y + tipLength * Math.sin(angle);
        const baseX = location.x - (tipLength / 2) * Math.cos(angle);
        const baseY = location.y - (tipLength / 2) * Math.sin(angle);
        const perpX = -Math.sin(angle) * halfWidth;
        const perpY = Math.cos(angle) * halfWidth;

        path.moveTo(tipX, tipY);
        path.lineTo(baseX + perpX, baseY + perpY);
        path.lineTo(baseX - perpX, baseY - perpY);
        path.closePath();
        if (hollow) {
            path.stroke({
                width: 0.5,
                color: pathColour,
            });
        } else {
            path.fill({
                color: pathColour,
            });
        }
    }

    _pathContainsCarrier(carrierMapObject: MapObject, path: Path) {
        return path.carriers.find((c) => c._id === carrierMapObject.data._id);
    }

    _pathID(objectA: MapObjectData<string>, objectB: MapObjectData<string>) {
        return objectA._id > objectB._id
            ? objectA._id + objectB._id
            : objectB._id + objectA._id;
    }
}

export default PathManager;
