// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

// Versión corregida: control de acceso explícito antes de transferir.
contract Target {
    address public immutable owner;

    error Unauthorized();

    constructor() payable {
        owner = msg.sender;
    }

    function withdrawAll() external {
        if (msg.sender != owner) revert Unauthorized();
        (bool ok, ) = payable(msg.sender).call{value: address(this).balance}("");
        require(ok, "transfer failed");
    }

    receive() external payable {}
}

// Actor externo sin privilegios, usado por la prueba de regresión.
contract UnauthorizedCaller {
    function drain(address t) external {
        Target(payable(t)).withdrawAll();
    }

    receive() external payable {}
}
