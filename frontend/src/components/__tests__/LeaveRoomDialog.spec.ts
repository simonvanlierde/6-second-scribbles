import { fireEvent, render } from "@testing-library/svelte";
import { tick } from "svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import LeaveRoomDialog from "@/components/LeaveRoomDialog.svelte";
import { useGameStore } from "@/stores/game.svelte";

const leaveRoomMock = vi.fn();
vi.mock("@/composables/useLeaveRoom", () => ({ useLeaveRoom: () => ({ leaveRoom: leaveRoomMock }) }));

describe("LeaveRoomDialog", () => {
  beforeEach(() => {
    useGameStore().reset();
    useGameStore().setLocalPlayer("", "");
    leaveRoomMock.mockReset();
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
      this.open = true;
    });
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
      this.open = false;
    });
  });
  it("asks before a player leaves mid-round, and leaves on confirm", async () => {
    useGameStore().gamePhase = "drawing";
    const { component, container } = render(LeaveRoomDialog);
    component.request();
    await tick();
    expect(HTMLDialogElement.prototype.showModal).toHaveBeenCalled();
    expect(leaveRoomMock).not.toHaveBeenCalled();
    await fireEvent.click(container.querySelector('[data-testid="hd-dialog-confirm"]')!);
    expect(leaveRoomMock).toHaveBeenCalledTimes(1);
  });
  it("stays in the room when the player cancels", async () => {
    useGameStore().gamePhase = "guessing";
    const { component, container } = render(LeaveRoomDialog);
    component.request();
    await tick();
    await fireEvent.click(container.querySelector('[data-testid="hd-dialog-cancel"]')!);
    expect(HTMLDialogElement.prototype.close).toHaveBeenCalled();
    expect(leaveRoomMock).not.toHaveBeenCalled();
  });
  it.each([
    ["drawing", false, "Leave game?", "Your drawing progress will be lost", "Leave", "Stay"],
    ["guessing", false, "Leave round?", "Your guesses will be lost", "Leave", "Stay"],
    ["lobby", true, "Leave room?", "Host will pass to another player when you leave.", "Leave room", "Stay"],
  ] as const)("explains what leaving costs (%s, host %s)", async (phase, host, title, message, confirm, cancel) => {
    const store = useGameStore();
    store.gamePhase = phase;
    store.localPlayerId = "p1";
    store.setPlayers([
      { id: "p1", name: "Host" },
      { id: "p2", name: "Guest" },
    ]);
    store.hostId = host ? "p1" : "p2";
    const { component, container, getByTestId } = render(LeaveRoomDialog);
    component.request();
    await tick();
    expect(container.textContent).toContain(title);
    expect(container.textContent).toContain(message);
    expect(getByTestId("hd-dialog-confirm").textContent).toContain(confirm);
    expect(getByTestId("hd-dialog-cancel").textContent).toContain(cancel);
  });
  it("falls back to the plain leave copy when the round ends with the dialog open", async () => {
    useGameStore().gamePhase = "drawing";
    const { component, container, getByTestId } = render(LeaveRoomDialog);
    component.request();
    await tick();
    useGameStore().gamePhase = "round_results";
    await tick();
    expect(container.textContent).toContain("Leave room?");
    expect(getByTestId("hd-dialog-confirm").textContent).toContain("Leave");
    expect(getByTestId("hd-dialog-cancel").textContent).toContain("Cancel");
  });
  it("leaves at once when there is nothing to lose", () => {
    const { component } = render(LeaveRoomDialog);
    component.request();
    expect(HTMLDialogElement.prototype.showModal).not.toHaveBeenCalled();
    expect(leaveRoomMock).toHaveBeenCalledTimes(1);
  });
});
