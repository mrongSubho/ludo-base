// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title Ownable2StepPausable
/// @notice Minimal two-step ownership transfer + emergency pause circuit breaker.
abstract contract Ownable2StepPausable {
    error OnlyOwner();
    error NotPendingOwner();
    error ZeroAddress();
    error Paused();

    address public owner;
    address public pendingOwner;
    bool public paused;

    event OwnershipTransferStarted(address indexed previousOwner, address indexed newOwner);
    event OwnerUpdated(address indexed newOwner);
    event PausedSet(bool paused);

    modifier onlyOwner() {
        if (msg.sender != owner) revert OnlyOwner();
        _;
    }

    modifier whenNotPaused() {
        if (paused) revert Paused();
        _;
    }

    constructor(address initialOwner) {
        if (initialOwner == address(0)) revert ZeroAddress();
        owner = initialOwner;
    }

    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == address(0)) revert ZeroAddress();
        pendingOwner = newOwner;
        emit OwnershipTransferStarted(owner, newOwner);
    }

    function acceptOwnership() external {
        if (msg.sender != pendingOwner) revert NotPendingOwner();
        owner = pendingOwner;
        pendingOwner = address(0);
        emit OwnerUpdated(owner);
    }

    function setPaused(bool p) external onlyOwner {
        paused = p;
        emit PausedSet(p);
    }
}
