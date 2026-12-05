// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

// SOLO PARA PRUEBAS LOCALES. Vulnerabilidad intencional: falta control de acceso.
contract Target {
    address public owner;

    constructor() payable {
        owner = msg.sender;
    }

    function withdrawAll() external {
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
