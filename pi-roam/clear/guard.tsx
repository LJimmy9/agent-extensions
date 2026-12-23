// The boundary around this plugin's own part of the page. Pi puts one around a whole view only, so a throw here would
// take the coding view with it, message box included. What threw is reported, and `fallback` shows in its place until
// the plugin or the page loads anew.

import { reportError } from "@earendil-works/pi-roam/v1";
import { Component, type ReactNode } from "react";

type GuardProps = {
	/** What failed, in its report (`clear: <what> failed`). */
	readonly what: string;
	readonly fallback: ReactNode;
	readonly children: ReactNode;
};

/** Renders `children`, or `fallback` once they threw. */
export class Guard extends Component<GuardProps, { readonly failed: boolean }> {
	constructor(props: GuardProps) {
		super(props);
		this.state = { failed: false };
	}

	static getDerivedStateFromError() {
		return { failed: true };
	}

	componentDidCatch(error: unknown): void {
		reportError(`clear: ${this.props.what} failed`, error);
	}

	render(): ReactNode {
		return this.state.failed ? this.props.fallback : this.props.children;
	}
}
