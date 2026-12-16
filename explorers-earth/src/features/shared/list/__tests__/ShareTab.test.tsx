import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (k: string, d?: string) => d ?? k }) }));
const exportElementPng = vi.hoisted(() => vi.fn().mockResolvedValue("data:image/png;base64,AA"));
const savePng = vi.hoisted(() => vi.fn());
vi.mock("../../../../utils/exportElementPng", () => ({ exportElementPng, savePng }));
import ShareTab from "../ShareTab";
import { adapterFixture, mockDisabledAccess } from "./adapterFixture";

describe("ShareTab", () => {
  it("copies the public link", async () => {
    mockDisabledAccess("list_1");
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<ShareTab adapter={adapterFixture({ status: "public" })} />);
    fireEvent.click(await screen.findByRole("button", { name: "Copy link" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("https://explorers.earth/smoketest1021/movies/comfort-movies"));
  });

  it("downloads the QR card at full size", async () => {
    mockDisabledAccess("list_1");
    render(<ShareTab adapter={adapterFixture({ status: "public" })} />);
    fireEvent.click(await screen.findByRole("button", { name: "Download QR" }));
    await waitFor(() => expect(exportElementPng).toHaveBeenCalledWith(screen.getByTestId("list-qr-card"), {}));
    await waitFor(() => expect(savePng).toHaveBeenCalledWith("data:image/png;base64,AA", "comfort-movies-qr.png"));
  });

  it("a draft list explains that the link works after publishing", async () => {
    mockDisabledAccess("list_1");
    render(<ShareTab adapter={adapterFixture({ status: "draft" })} />);
    expect(await screen.findByText("Publish this list to share it. Only you can see drafts.")).toBeInTheDocument();
    expect(screen.queryByTestId("list-qr-card")).toBeNull();
    expect(screen.queryByRole("button", { name: "Download QR" })).toBeNull();
    expect(screen.getByRole("button", { name: "Copy link" })).toBeDisabled();
  });

  it("leaves the private-sharing placeholder out of published lists", async () => {
    mockDisabledAccess("list_1");
    render(<ShareTab adapter={adapterFixture({ status: "public" })} />);
    await screen.findByRole("button", {name:"Copy link"});
    expect(screen.queryByText(/Private sharing/)).toBeNull();
  });

  it("renders nothing without a list", () => {
    const { container } = render(<ShareTab adapter={adapterFixture({ list: null })} />);
    expect(container).toBeEmptyDOMElement();
  });
});
