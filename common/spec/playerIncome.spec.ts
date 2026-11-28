import { PlayerIncomeService } from "../src/services/playerIncome";
import type {
    Game,
    GameBankingReward,
    GameBankingRewardEconomyScale,
} from "../src/types/common/game";
import type { Player } from "../src/types/common/player";

const BANKING_CYCLE_REWARD_MULTIPLIER = 10;
const BANKING_LEVEL = 2;
const STAR_COUNT = 3;
const TOTAL_ECO = 10;

// banking level * multiplier = 2 * 10 = 20 base credits.
const BASE_REWARD = BANKING_LEVEL * BANKING_CYCLE_REWARD_MULTIPLIER;

let enabledTechnologies: Set<string>;

const technologyServiceFake = {
    isTechnologyEnabled: (_game: unknown, technology: string) =>
        enabledTechnologies.has(technology),
};

const service = new PlayerIncomeService<string>(
    {} as any, // starService
    technologyServiceFake as any, // technologyService
    {} as any, // playerStatisticsService
    {} as any, // starDataService
    {} as any, // specialistValueService
);

const makeGame = (
    bankingReward: GameBankingReward,
    bankingRewardEconomyScale?: GameBankingRewardEconomyScale,
): Game<string> =>
    ({
        settings: {
            technology: {
                bankingReward,
                bankingRewardEconomyScale,
            },
        },
        constants: {
            player: {
                bankingCycleRewardMultiplier: BANKING_CYCLE_REWARD_MULTIPLIER,
            },
        },
    }) as any;

const player = {
    _id: "player1",
    research: {
        banking: { level: BANKING_LEVEL },
    },
} as any as Player<string>;

describe("PlayerIncomeService", () => {
    beforeEach(() => {
        enabledTechnologies = new Set(["banking"]);
    });

    describe("getBankingReward", () => {
        it("should apply the low economy scale (0.15) for standard banking", () => {
            const game = makeGame("standard", "low");

            // 20 + 0.15 * 2 * 10 = 23
            expect(
                service.getBankingReward(game, player, STAR_COUNT, TOTAL_ECO),
            ).toBe(BASE_REWARD + 0.15 * BANKING_LEVEL * TOTAL_ECO);
        });

        it("should apply the medium economy scale (0.3) for standard banking", () => {
            const game = makeGame("standard", "medium");

            // 20 + 0.3 * 2 * 10 = 26
            expect(
                service.getBankingReward(game, player, STAR_COUNT, TOTAL_ECO),
            ).toBe(BASE_REWARD + 0.3 * BANKING_LEVEL * TOTAL_ECO);
        });

        it("should apply the high economy scale (0.45) for standard banking", () => {
            const game = makeGame("standard", "high");

            // 20 + 0.45 * 2 * 10 = 29
            expect(
                service.getBankingReward(game, player, STAR_COUNT, TOTAL_ECO),
            ).toBe(BASE_REWARD + 0.45 * BANKING_LEVEL * TOTAL_ECO);
        });

        it("should fall back to the low economy scale when the setting is missing (games created before it existed)", () => {
            const game = makeGame("standard", undefined);

            expect(
                service.getBankingReward(game, player, STAR_COUNT, TOTAL_ECO),
            ).toBe(BASE_REWARD + 0.15 * BANKING_LEVEL * TOTAL_ECO);
        });

        it("should ignore the economy scale for legacy banking", () => {
            const game = makeGame("legacy", "high");

            expect(
                service.getBankingReward(game, player, STAR_COUNT, TOTAL_ECO),
            ).toBe(BASE_REWARD);
        });

        it("should return 0 when banking is not enabled", () => {
            enabledTechnologies = new Set();
            const game = makeGame("standard", "high");

            expect(
                service.getBankingReward(game, player, STAR_COUNT, TOTAL_ECO),
            ).toBe(0);
        });

        it("should return 0 when the player owns no stars", () => {
            const game = makeGame("standard", "high");

            expect(service.getBankingReward(game, player, 0, TOTAL_ECO)).toBe(
                0,
            );
        });
    });
});
